pipeline {
  agent any

  environment {
    IMAGE          = "products-api"
    TAG            = "${env.GIT_COMMIT}"
    CONTAINER      = "products-api"
    APP_PORT       = "3001"
    HEALTH_URL     = "http://localhost:3001/health"
    // Rollback trigger constants (documented in README):
    HEALTH_RETRIES = "5"   // attempts
    HEALTH_DELAY   = "3"   // seconds between attempts
    HEALTH_TIMEOUT = "2"   // seconds per curl attempt
    // DATABASE_URL is injected from Jenkins credentials, never stored in the repo.
    DATABASE_URL   = credentials('products-db-url')
  }

  stages {
    stage('Build') {
      steps {
        sh 'docker build -t $IMAGE:$TAG .'
      }
    }

    stage('Test') {
      steps {
        sh '''
          docker rm -f pg-ci || true
          docker network rm ci-net || true
          docker network create ci-net
          docker run -d --name pg-ci --network ci-net \
            -e POSTGRES_PASSWORD=ci -e POSTGRES_DB=ci_db postgres:16
          for i in $(seq 1 15); do
            docker exec pg-ci pg_isready -U postgres && break
            sleep 2
          done
          docker run --rm --network ci-net \
            -v "$WORKSPACE":/app -w /app \
            -e DATABASE_URL="postgresql://postgres:ci@pg-ci:5432/ci_db?schema=public" \
            node:20-slim sh -c "apt-get update -y && apt-get install -y openssl && npm ci && npx prisma migrate deploy && npm test"
        '''
      }
      post {
        always {
          sh '''
            docker rm -f pg-ci || true
            docker network rm ci-net || true
          '''
        }
      }
    }

    stage('Capture known-good') {
      steps {
        script {
          env.PREVIOUS_TAG = sh(
            script: "docker inspect --format='{{index .Config.Image}}' $CONTAINER 2>/dev/null | sed 's/.*://' || true",
            returnStdout: true
          ).trim()
          echo "Previous known-good tag: '${env.PREVIOUS_TAG}'"
        }
      }
    }

    stage('Deploy') {
      steps {
        sh '''
          docker rm -f $CONTAINER || true
          docker run -d --name $CONTAINER \
            --network app-net \
            -p $APP_PORT:3001 \
            -e DATABASE_URL="$DATABASE_URL" \
            -e PORT=3001 \
            $IMAGE:$TAG
        '''
      }
    }

    stage('Health check') {
      steps {
        script {
          def healthy = false
          for (int i = 1; i <= env.HEALTH_RETRIES.toInteger(); i++) {
            def status = sh(
              script: "curl -s -m ${env.HEALTH_TIMEOUT} -o /tmp/health.out -w '%{http_code}' ${env.HEALTH_URL} || echo 000",
              returnStdout: true
            ).trim()
            def body = sh(script: "cat /tmp/health.out 2>/dev/null || true", returnStdout: true).trim()
            echo "Attempt ${i}/${env.HEALTH_RETRIES}: HTTP ${status} body=${body}"
            if (status == "200" && body.contains('"status":"healthy"')) {
              healthy = true
              break
            }
            sleep env.HEALTH_DELAY.toInteger()
          }
          if (!healthy) {
            error("Health check failed after ${env.HEALTH_RETRIES} attempts — triggering rollback")
          }
        }
      }
    }
  }

  post {
    failure {
      script {
        if (env.PREVIOUS_TAG?.trim()) {
          echo "Rolling back to previous known-good tag: ${env.PREVIOUS_TAG}"
          sh '''
            docker rm -f $CONTAINER || true
            docker run -d --name $CONTAINER \
              --network app-net \
              -p $APP_PORT:3001 \
              -e DATABASE_URL="$DATABASE_URL" \
              -e PORT=3001 \
              $IMAGE:$PREVIOUS_TAG
          '''
        } else {
          echo "No previous known-good image to roll back to (first deploy)."
        }
      }
    }
  }
}
