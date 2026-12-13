terraform {
  required_providers {
    docker = {
      source  = "kreuzwerker/docker"
      version = "~> 3.0.1"
    }
  }
}

provider "docker" {}

# 1. Dedicated private network for CodeLens services
resource "docker_network" "codelens_net" {
  name = "codelens-tf-net"
}

# 2. Persistent storage volume for PostgreSQL
resource "docker_volume" "pg_data" {
  name = "codelens-tf-pgdata"
}

# 3. PostgreSQL + pgvector container
resource "docker_image" "postgres_image" {
  name         = "pgvector/pgvector:pg16"
  keep_locally = true
}

resource "docker_container" "postgres_container" {
  name  = "codelens-tf-postgres"
  image = docker_image.postgres_image.image_id

  networks_advanced {
    name = docker_network.codelens_net.name
  }

  env = [
    "POSTGRES_USER=codelens",
    "POSTGRES_PASSWORD=codelens_dev_password",
    "POSTGRES_DB=codelens",
  ]

  ports {
    internal = 5432
    external = 5433 # Uses 5433 so it doesn't clash with docker-compose on 5432
  }

  volumes {
    volume_name    = docker_volume.pg_data.name
    container_path = "/var/lib/postgresql/data"
  }
}

# 4. Redis container (BullMQ queue + query cache)
resource "docker_image" "redis_image" {
  name         = "redis:7-alpine"
  keep_locally = true
}

resource "docker_container" "redis_container" {
  name  = "codelens-tf-redis"
  image = docker_image.redis_image.image_id

  networks_advanced {
    name = docker_network.codelens_net.name
  }

  ports {
    internal = 6379
    external = 6380 # Uses 6380 so it doesn't clash with docker-compose on 6379
  }
}

# 5. Outputs
output "postgres_url" {
  value = "postgres://codelens:codelens_dev_password@localhost:5433/codelens"
}

output "redis_url" {
  value = "redis://localhost:6380"
}