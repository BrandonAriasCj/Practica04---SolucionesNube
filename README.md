# Practica 04 – SolNube

## Objetivo
- Crear una instancia EC2 Ubuntu 20 y abrir el puerto `3000` con CloudFormation.
- Implementar una app Node.js con registro/login y autenticación de 2 pasos (TOTP Google Authenticator).
- Usar PostgreSQL en RDS.
- Contenerizar con `Dockerfile` y `docker-compose`.

## Requisitos
- Cuenta AWS con VPC y subredes disponibles.
- `Docker` y `docker-compose` instalados localmente.

## Ejecución local
- Copiar `.env.example` a `.env` si se desea ejecutar sin `compose`.
- Ejecutar con `docker-compose`:

```bash
docker-compose up --build
```

- La API queda en `http://localhost:3000`.

## Endpoints
- `POST /register` body: `{ email, password }`
- `POST /login` body: `{ email, password }`
  - Si tiene 2FA: responde `{ requires2fa: true, temp_token }`.
- `POST /2fa/enable` header `Authorization: Bearer <token>`.
  - Responde `{ otpAuthUrl, qr }` para escanear en Google Authenticator.
- `POST /2fa/verify` body: `{ code, temp_token }` para login, o header `Authorization` para habilitar.
- `GET /me` header `Authorization`.

## Despliegue en AWS
### 1) CloudFormation
- Parámetros requeridos al crear el stack con `aws/cloudformation.yml`:
  - `VpcId`: VPC destino.
  - `PublicSubnetId`: Subred pública para EC2.
  - `DBSubnetIds`: Lista de subredes para RDS (2 o más).
  - `KeyName`: Par de llaves para SSH.
  - `DBUsername`, `DBPassword`, `DBName`.
  - `InstanceType` opcional.
- El stack crea:
  - EC2 Ubuntu 20 con Docker instalado y SG que abre `22` y `3000`.
  - RDS PostgreSQL accesible desde la SG de EC2.
- Outputs:
  - `Ec2PublicIp`: IP pública de EC2.
  - `RdsEndpoint`: host del RDS.

### 2) Ejecutar la app en EC2
- Conectarse por SSH usando `KeyName`.
- Copiar el repositorio al servidor.
- Exportar variables y levantar con compose para AWS:

```bash
export DB_HOST=<RdsEndpoint>
export DB_PORT=5432
export DB_USER=<DBUsername>
export DB_PASSWORD=<DBPassword>
export DB_NAME=<DBName>
export JWT_SECRET=<un-secreto>
export PORT=3000
docker compose -f docker-compose.aws.yml up --build -d
```

- Verificar en `http://<Ec2PublicIp>:3000`.

## Notas
- En local `docker-compose.yml` levanta la BD y la app.
- En AWS usar `docker-compose.aws.yml` y RDS.
