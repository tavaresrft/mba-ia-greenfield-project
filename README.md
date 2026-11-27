# StreamTube — Plataforma de Compartilhamento de Vídeos

Projeto da disciplina **Desenvolvimento de Aplicações de IA** do MBA de Engenharia de Software com IA da [Full Cycle](https://fullcycle.com.br).

Este é um projeto greenfield desenvolvido para demonstrar como construir uma aplicação do zero utilizando IA de forma adequada no processo de desenvolvimento.

## Professor

<a href="https://github.com/argentinaluiz">
    <img src="https://avatars.githubusercontent.com/u/4926329?v=4?s=100" width="100px;" alt=""/>
    <br />
    <sub>
        <b>Luiz Carlos</b>
    </sub>
</a>

---

## Quadro Branco

- [Quadro Branco](./whiteboard.png)

---

## 🎨 Design System (Figma)

- [FC Tube.fig](./FC%20Tube.fig) — arquivo-fonte do **design system** do projeto no Figma.
- [FC Tube sem padrão.fig](./FC%20Tube%20sem%20padrao.fig) — arquivo-fonte puro, sem tokens, cores, tipografia e espaçamento.

Contém os fundamentos visuais do StreamTube — tokens (cores, tipografia, espaçamento, raios), componentes e as telas da plataforma. É a referência de design para a implementação do frontend: os componentes em `next-frontend/components/ui` (shadcn) e os tokens em `next-frontend/app/globals.css` derivam deste arquivo. Abra-o no Figma (`Arquivo → Importar`) para consultar especificações e estados visuais.

---

## 📋 Pré-requisitos

- Docker e Docker Compose
- Node.js v25+ (para rodar os testes E2E do Playwright no host)
- npm

## 🏗️ Arquitetura

O projeto é um monorepo baseado em containers Docker. Cada subprojeto sobe sua própria stack via `docker compose`.

- **Frontend** (Next.js 16, App Router + React Server Components) — interface da plataforma. Segue o **modelo BFF**: o navegador nunca chama a API NestJS diretamente; todo tráfego passa por Route Handlers same-origin em `app/api/**`, que fazem proxy server-side para a API.
- **API** (NestJS 11) — regras de negócio, autenticação (JWT + refresh token rotation), envio de e-mails e acesso ao banco.
- **Database** (PostgreSQL 17) — usuários, canais, autenticação e persistência inicial de vídeos, sessões, outbox, jobs e interações.
- **Email Service** (Mailpit) — captura os e-mails transacionais (confirmação de conta e recuperação de senha) em uma UI local.
- **Video Worker** (FFmpeg/ffprobe) — consumidor no serviço `video-worker` do Compose; o perfil `worker-tools` executa diagnósticos.
- **Object Storage** — MinIO local compatível com S3, com bucket inicializado por script e proxy Caddy para acesso externo.
- **Message Queue** — RabbitMQ local, outbox e consumidor de eventos de vídeo.

O diagrama de arquitetura completo (C4) está em `docs/diagrams/software-arch.mermaid`.

## 🚀 Como rodar

Os dois subprojetos têm stacks Docker **separadas**. Suba primeiro o backend, rode as migrations e depois o frontend.

### 1. Backend (NestJS, PostgreSQL, Mailpit, MinIO e RabbitMQ)

Na primeira execução, crie `nestjs-project/.env` a partir de `.env.example` e defina os segredos JWT de desenvolvimento. As credenciais de exemplo são locais. Configure `S3_ALLOWED_ORIGIN` e `MINIO_CORS_ORIGINS` conforme a origem do cliente; para o frontend na porta 3001, use `http://localhost:3001`. Para consultar Swagger, defina `SWAGGER_ENABLED=true`.

```bash
cd nestjs-project

# Constrói a imagem local do MinIO e inicia os serviços de infraestrutura
docker compose build minio
docker compose up -d db mailpit minio rabbitmq s3-proxy nestjs-api

# Instala dependências no container e inicializa o bucket privado
docker compose exec nestjs-api npm install
docker compose run --rm minio-init

# Aplica as migrations no banco configurado (sem synchronize)
docker compose exec nestjs-api npm run migration:run

# Inicia o worker e a API em modo de desenvolvimento
docker compose up -d --build video-worker
docker compose exec -d nestjs-api npm run start:dev
```

O `Dockerfile.minio` compila o MinIO a partir de código-fonte fixado, portanto o primeiro build precisa baixar esse código. O inicializador cria o bucket se necessário e falha caso encontre uma política de bucket existente. `minio-data` e `rabbitmq-data` são volumes persistentes; veja [MINIO.md](nestjs-project/MINIO.md) para inicialização e limitações do storage; o endereço externo atual do proxy é a porta 9002, conforme abaixo. O serviço `minio-init` é executado separadamente acima, após a instalação do SDK no container.

| Serviço | Endereço no host |
|---------|------------------|
| API NestJS | http://localhost:3300 |
| PostgreSQL | `localhost:5432` |
| Mailpit | http://localhost:8025 |
| MinIO API / console | http://localhost:9000 / http://localhost:9001 |
| Proxy S3 para URLs externas | http://localhost:9002 |
| RabbitMQ / painel | `localhost:5672` / http://localhost:15672 |
| Swagger, quando habilitado | http://localhost:3300/api/docs |

Dentro do Compose, a API acessa PostgreSQL em `db:5432`, MinIO em `minio:9000` e RabbitMQ em `rabbitmq:5672`. A URL pública S3 é assinada para o endereço acessível ao cliente, normalmente `http://localhost:9002`; não troque o hostname depois de assinar. O proxy possui uma origem configurável.

Para executar somente o diagnóstico da imagem FFmpeg/ffprobe: `docker compose --profile worker-tools run --rm video-worker-base`. Essa imagem informa componentes `nonfree`; a análise de licenças para distribuição permanece pendente. O Compose habilita o publicador de outbox na API e define o serviço `video-worker`; confira migrations, bucket e dependências antes de iniciar o fluxo.

### 2. Frontend (Next.js)

```bash
cd next-frontend

# Configure o .env.local com as variáveis necessárias ao frontend
# API_URL aponta para o backend; SESSION_PASSWORD protege a sessão (iron-session)

docker compose up -d
docker compose exec next-frontend npm install        # apenas na primeira vez
docker compose exec -d next-frontend npm run dev
```

A aplicação ficará disponível em **http://localhost:3001**.

> As stacks são separadas. Configure no frontend o endereço do backend acessível a partir do container; para acessar a porta publicada no host, use `http://host.docker.internal:3300` quando esse hostname estiver configurado.

## 🧪 Testes

### Backend (Jest)

```bash
cd nestjs-project
docker compose exec nestjs-api npm test -- --runInBand # unitários + integração
docker compose exec nestjs-api npm run test:e2e -- --runInBand # end-to-end
docker compose exec nestjs-api npm run test:cov       # cobertura
```

Sufixos: `*.spec.ts` (unitário), `*.integration-spec.ts` (integração com banco real), `*.e2e-spec.ts` (end-to-end). Testes de integração/e2e rodam com `--runInBand`.

### Frontend (Vitest + Playwright)

```bash
cd next-frontend
docker compose exec next-frontend npm test            # unitários + integração (Vitest + MSW)
npx playwright test                                   # end-to-end (no host, com dev server em MSW_ENABLED=true)
```

Sufixos: `*.test.ts(x)` (unitário), `*.integration.test.ts(x)` (Route Handlers com MSW), `*.e2e-spec.ts` (Playwright). MSW intercepta as chamadas à API NestJS — os testes nunca batem no backend real.

## ✅ Funcionalidades implementadas

**Fase 01 — Configuração base** e **Fase 02 — Autenticação** estão concluídas (backend + frontend).

### Vídeos e interações

O backend contém entidades e migrations de vídeos, sessões multipart, outbox e jobs. A API oferece operações de criação de sessão, assinatura e consulta de partes, conclusão e cancelamento. O worker consome eventos no RabbitMQ, verifica o SHA-256 do original e utiliza FFmpeg/ffprobe para produzir vídeo e thumbnail.

As rotas de vídeos incluem URLs para reprodução, thumbnail e download do proprietário, publicação e despublicação, consulta e busca pública e inscrições em canais. As URLs assinadas valem **15 minutos**; o limite configurado para upload é **10 GB decimais**.

Para acompanhar os requisitos e as evidências, consulte [progresso](docs/phases/phase-03-videos/progress.md), [decisões](docs/phases/phase-03-videos/decisoes-pendentes.md) e a [task 14](markdowns/tasks/14-conclusao-desafio.md).

### Autenticação (Fase 02)

Fluxo completo de **cadastro → confirmação por e-mail → login → recuperação de senha**, com canal criado automaticamente para cada usuário (a partir do prefixo do e-mail).

Endpoints da API (`nestjs-project`):

| Método & Rota | Descrição |
|---------------|-----------|
| `POST /auth/register` | Cadastro de usuário (cria usuário + canal) |
| `GET /auth/confirm-email?token=` | Confirmação de conta via link do e-mail |
| `POST /auth/resend-confirmation` | Reenvio do e-mail de confirmação |
| `POST /auth/login` | Login (retorna access + refresh token) |
| `POST /auth/refresh` | Rotação de refresh token (com family + grace period) |
| `POST /auth/logout` | Revoga os refresh tokens da sessão |
| `POST /auth/forgot-password` | Solicita e-mail de recuperação de senha |
| `POST /auth/reset-password` | Redefine a senha via token |
| `GET /auth/me` | Dados do usuário autenticado (protegido por JWT) |

Telas e Route Handlers BFF (`next-frontend`):

- `/(auth)/signup`, `/(auth)/login`, `/(auth)/forgot-password` — formulários com React Hook Form + Zod e validação inline.
- `app/api/auth/{signup,login,logout,forgot-password}` — proxy same-origin para a API.

Segurança: senhas com **Argon2**, **JWT** com `JwtAuthGuard` global (opt-out via `@Public()`), **rotação de refresh token** com detecção de reuso, **rate limiting** (`ThrottlerGuard`) nos endpoints de auth, e sessão no navegador via **iron-session** (cookies HTTP-only).

## 🛠️ Estrutura do Projeto

```
green-field-ia-project/
├── docs/
│   ├── project-plan.md                  # Planejamento geral do projeto
│   ├── phases/                          # Planos e implementação por fase
│   │   ├── phase-01-configuracao-base/
│   │   ├── phase-02-auth/               # Auth (backend)
│   │   └── phase-02-auth-frontend/      # Auth (frontend)
│   └── diagrams/
│       └── software-arch.mermaid        # Diagrama de arquitetura (C4)
├── nestjs-project/                      # Backend API (NestJS 11)
│   ├── src/
│   │   ├── auth/                        # Cadastro, login, JWT, refresh, reset de senha
│   │   ├── users/                       # Entidade e serviço de usuários
│   │   ├── channels/                    # Canal 1:1 por usuário (nickname do e-mail)
│   │   ├── mail/                        # Envio de e-mails (templates Handlebars)
│   │   ├── videos/                      # Vídeos, storage multipart e outbox
│   │   ├── common/                      # Filtros, pipes e exceptions de domínio
│   │   ├── config/                      # Configs namespaced (Joi)
│   │   └── database/                    # data-source, migrations e seeds
│   ├── test/                            # Testes e2e
│   ├── compose.yaml                     # API, PostgreSQL, Mailpit, MinIO, proxy e RabbitMQ
│   └── Dockerfile.dev
├── next-frontend/                       # Frontend (Next.js 16, App Router)
│   ├── app/                             # Rotas, layouts, páginas e Route Handlers BFF
│   ├── components/                      # Componentes de auth, UI (shadcn) e ícones
│   ├── lib/                             # env, api (openapi-fetch), auth/session
│   ├── mocks/                           # MSW (handlers + server)
│   ├── tests/                           # E2E (Playwright)
│   ├── compose.yaml                     # Docker Compose (dev server)
│   └── Dockerfile.dev
├── CLAUDE.md                            # Instruções para IA
├── FC Tube.fig                          # Design system do projeto (Figma)
├── whiteboard.png                       # Quadro branco do projeto
└── README.md
```

## 📚 Fases do Projeto

| Fase | Descrição |
|------|-----------|
| **01** | Configuração Base do Projeto |
| **02** | Cadastro, Login e Gerenciamento de Conta |
| **03** | Upload e Processamento de Vídeos |
| **04** | Gerenciamento de Vídeos e Canal |
| **05** | Página de Visualização do Vídeo |
| **06** | Interações Sociais (Likes, Comentários, Inscrições) |
| **07** | Página Inicial, Busca e Finalização |

Detalhes completos em `docs/project-plan.md`.

## 📖 Stack Tecnológica

| Camada | Tecnologia |
|--------|------------|
| Frontend | Next.js 16, React 19, TypeScript, Tailwind CSS 4, shadcn/ui, React Hook Form + Zod, iron-session, openapi-fetch |
| Backend | NestJS 11, TypeScript, TypeORM, JWT, Argon2, Mailer (Handlebars) |
| Banco de Dados | PostgreSQL 17 |
| E-mail (dev) | Mailpit |
| Armazenamento local | MinIO, SDK S3 e proxy Caddy |
| Fila | RabbitMQ e outbox |
| Processamento de vídeo | FFmpeg/ffprobe |
| Containerização | Docker, Docker Compose |
| Testes | Jest, Supertest (backend); Vitest, MSW, Playwright (frontend) |
| Qualidade | ESLint, Prettier |
