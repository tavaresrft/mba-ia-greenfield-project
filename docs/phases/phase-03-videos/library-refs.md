# Referências de bibliotecas — Fase 03

**Histórico:** Context7 esteve indisponível em 25/11/2026 e foi consultado parcialmente em 26/11 via MCP público, conforme registro abaixo. Antes de implementar cada biblioteca, concluir a consulta correspondente à versão instalada ou selecionada; registrar IDs, versão, consultas, APIs e divergências aqui. Os links da tabela inicial não comprovam consulta via Context7.

| Componente | Versão no manifesto ou seleção | Referência | Situação |
|---|---|---|---|
| NestJS | ^11.0.1 | https://docs.nestjs.com/ | verificar lock e consultar Context7 |
| TypeORM | ^0.3.28 | https://typeorm.io/ | verificar lock e consultar Context7 |
| PostgreSQL | imagem 17 | https://www.postgresql.org/docs/17/ | validar versão efetiva |
| AWS SDK JS v3 / S3 | 3.988.0 instalado | https://docs.aws.amazon.com/AWSJavaScriptSDK/v3/latest/ | bloqueado por Context7 |
| Cliente AMQP | amqplib 0.10.8 instalado | https://www.rabbitmq.com/docs/ | bloqueado por Context7 |
| FFmpeg/ffprobe | não instalado no projeto; imagem e versão a fixar | https://ffmpeg.org/documentation.html | validar codecs e licença |
| MinIO / RabbitMQ | versões de imagem a fixar no SI-03.1 | https://min.io/docs/ ; https://www.rabbitmq.com/docs/ | validar compatibilidade |

Fixar versões no lockfile e imagens por versão/digest durante implementação; não inventar versão instalada nem pressupor compatibilidade de checksum entre provedores.

## Consulta parcial — 26/11/2026

O servidor MCP público `https://mcp.context7.com/mcp` foi acessado diretamente via JSON-RPC, sem configurá-lo nesta sessão; `initialize`, `tools/list`, `resolve-library-id` e `query-docs` responderam. Não foram enviados dados do repositório ou credenciais. Consulta parcial não encerra as pendências de versões, testes e configuração MCP.

| Context7 ID | Consulta e resultado | Limitação |
|---|---|---|
| `/aws/aws-sdk-js-v3/v3.988.0` | URLs assinadas e checksums: documentação do presigner menciona `unhoistableHeaders` para exigir cabeçalhos checksum assinados. [Fonte](https://github.com/aws/aws-sdk-js-v3/blob/v3.988.0/packages/s3-request-presigner/README.md) | Exemplo retornado é PutObject; não comprova multipart no MinIO. Versão consultada está instalada; integração ainda pendente. |
| `/amqp-node/amqplib` | `createConfirmChannel`, `waitForConfirms` e fila durável. [Fonte](https://github.com/amqp-node/amqplib) | Resultado sem versão; consultar versão efetivamente selecionada antes de implementar. |
| `/minio/docs` | Diferenças descritas para CORS e multipart. [Fonte](https://github.com/minio/docs/blob/main/source/reference/s3-api-compatibility.rst) | Documentação sem versão e possivelmente diferente da imagem a selecionar; não comprova suporte de checksum nem configuração de CORS na versão escolhida. |

Persistem consultas e fixação das versões de NestJS, TypeORM, amqplib, MinIO, RabbitMQ e FFmpeg para a implementação. Repetir por versão e verificar compatibilidade efetiva com testes.

## Consultas adicionais via MCP Context7

As consultas a seguir foram feitas diretamente ao servidor MCP público, com `resolve-library-id` e `query-docs`. Versões instaladas verificadas em `nestjs-project/package-lock.json`: `@nestjs/common` 11.1.16, `@nestjs/config` 4.0.3, TypeORM 0.3.28 e `pg` 8.20.0.

| Componente e ID consultado | Resultado e limites |
|---|---|
| NestJS `/nestjs/docs.nestjs.com/__branch__11.0.0` | `ConfigModule.forRoot` aceita schema Joi e `registerAs` configura namespace. [Fonte](https://github.com/nestjs/docs.nestjs.com/blob/11.0.0/content/techniques/configuration.md). A documentação retornada corresponde à linha 11.0.0, não à versão exata instalada 11.1.16. |
| TypeORM `/typeorm/typeorm/0.3.28` | Migrations usam por padrão uma transação única; modos `each` e `none` têm semânticas distintas. [Fonte](https://github.com/typeorm/typeorm/blob/0.3.28/docs/docs/migrations/08-faking.md). |
| RabbitMQ `/rabbitmq/rabbitmq-server/v4.2.9` | `rabbitmq-diagnostics check_running` verifica se a aplicação está ativa. [Fonte](https://github.com/rabbitmq/rabbitmq-server/blob/v4.2.9/deps/rabbit/docs/rabbitmq-diagnostics.8). A imagem local selecionada é 4.2.9-management. |
| FFmpeg `/websites/ffmpeg_documentation` | A documentação mostra `libx264`, AAC e `movflags=+faststart`. [Fonte](https://ffmpeg.org/ffmpeg-all.html). Referência não fixada por versão; codecs e licença da imagem ainda devem ser verificados. |
| Docker Compose `/docker/compose` | `service_completed_successfully` espera término com código zero de dependência; `service_started` não comprova prontidão. [Fonte](https://github.com/docker/compose/blob/main/pkg/compose/dependency_wait.go). Não foi retornada a versão 2.29.7 instalada. |

Ainda faltam versões exatas de AMQP, MinIO e FFmpeg e a demonstração prática de compatibilidade multipart/checksum. Estas referências não são evidência de execução dos serviços.

## Dependências e imagens baixadas

- `@aws-sdk/client-s3` e `@aws-sdk/s3-request-presigner` 3.988.0 e `amqplib` 0.10.8 foram instalados com versões exatas no manifesto e lockfile. A documentação amqplib consultada anteriormente não identifica a versão; conferir correspondência antes do uso.
- Imagem local `rabbitmq:4.2.9-management` baixada; digest `sha256:a3afd4d8dcae7d2baccc92500da74516057ed3babb7d37cf405715bb7c798660`.
- Imagem `jrottenberg/ffmpeg:7.1-ubuntu` baixada; digest `sha256:292a972c60356abd651d9a4f9c808c13e7473f65ad400b7eb99215f4e571931d`. Relata FFmpeg 7.1 com libx264 e configuração `--enable-nonfree`; não foi aprovada para distribuição nem como imagem final do worker; verificar licenças antes de usá-la.
- Docker Hub recusou `minio/minio` e `minio/mc`; Quay também retornou unauthorized. Construída localmente imagem experimental `streamtube-minio:RELEASE.2025-04-22T22-12-26Z` a partir do código oficial no commit `0d7408fc9969caf07de6a8c3a84f9fbb10a6739e`, com Go 1.24.2 e Dockerfile temporário em `/tmp/streamtube-minio-source/Dockerfile.local`. A imagem é local e `--version` informa `DEVELOPMENT.GOGET`; `Dockerfile.minio` agora registra a receita de build, ainda sem confirmação de build limpo; servidor local respondeu ao healthcheck e inicialização do bucket; compatibilidade multipart e Range ainda não foi comprovada. Não considerá-la imagem de produção.
- `npm install` relatou 62 vulnerabilidades na árvore completa (1 baixa, 34 moderadas, 24 altas e 3 críticas); não se atribuiu causa às novas dependências.
