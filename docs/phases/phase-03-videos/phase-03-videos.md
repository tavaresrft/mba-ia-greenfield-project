# Plano executável — Fase 03

**Estado:** planejamento revisado com as escolhas respondidas; decisões e condições por SI estão em [validação](validation.md). As decisões e seus limites estão em [decisões](../../decisions/technical-decisions-phase-03-videos.md). Cada SI exige registrar evidências em [progress.md](progress.md).

## Technical Specifications

### Data Model

- `videos`: UUID PK, `channel_id` FK, `public_id` único, título, upload_state, processing_state, geração, chaves de original/derivado/thumbnail, duração, metadados, erro sanitizado, timestamps e versão para concorrência. Nenhuma URL assinada persistida.
- `upload_sessions`: UUID PK, video_id FK, chave privada, upload_id do provedor, tamanho, SHA-256 declarado, tamanho de parte, estado, idempotency_key por dono, expiração e versão; únicas para operação ativa e chave de idempotência. Lista de partes é reconciliada com storage paginado; ETags/checksums são validados sem acreditar no cliente.
- `outbox`: event_id UUID único, vídeo, geração, correlação, tipo/versão de schema, payload mínimo, status, tentativas, timestamps; unicidade por vídeo/geração/evento. `processing_jobs`: vídeo/geração únicos, tentativa, lease_token, lease_until, status e erro. Índices para reconciliação e leases expirados; migração reversível e restrições explícitas.
- Estados upload: `initiating → uploading → completing → completed`, ou `uploading → cancelling → cancelled`, ou `uploading → expired`; falhas externas deixam estado intermediário recuperável. Processing: `not_started → queued → processing → ready`, `processing → queued` em retry, `processing → failed` em falha permanente/esgotada; reprocessamento explícito incrementa geração e volta a queued. Somente `completed` pode enfileirar. Comandos usam lock/CAS e versão; conclusão e cancelamento são mutuamente exclusivos. Completion repetida retorna mesmo resultado; operação conflitante retorna 409. Ao completar objeto fora do banco, reconciliar por chave, tamanho, checksum e upload_id antes de registrar outbox; não criar segundo objeto/job. Lease expirado é recuperado por nova tentativa com fencing, nunca pela sobrescrita cega de ready.

### API Contracts

Todas as rotas usam JWT e vínculo ao canal; `publicId` não autoriza. Corpos JSON; erros no envelope existente. `Idempotency-Key` obrigatório em criação; reuso com payload diferente retorna 409. Rotas exemplificam contrato planejado e devem entrar no OpenAPI.

| Método e rota | Entrada / resultado |
|---|---|
| POST /videos/uploads | título, tamanho em bytes, SHA-256 hexadecimal; 201 com publicId, sessionId, partSize, expiração; repetição igual retorna mesma sessão |
| GET /videos/:publicId | 200 com metadados, estados e progresso; sem chaves internas |
| GET /videos/:publicId/uploads/:sessionId | 200 com partes enviadas paginadas, ETag/checksum, tamanho, expiração; cliente compara SHA-256 antes de retomar |
| POST /videos/:publicId/uploads/:sessionId/parts | números de partes e checksums; 200 URLs PUT temporárias, expiração; validar intervalo e tamanho previsto |
| POST /videos/:publicId/uploads/:sessionId/complete | lista ordenada de números, ETags e checksums; 202 processing queued ou resultado idempotente; confirmar lista com storage, tamanho total e hash no worker |
| DELETE /videos/:publicId/uploads/:sessionId | 204 após cancelamento; repetição 204; conflito se já concluído |
| POST /videos/:publicId/playback-url | 200 URL GET temporária do derivado e expiração, somente ready |
| POST /videos/:publicId/thumbnail-url | 200 URL GET temporária da thumbnail, somente ready |
| POST /videos/:publicId/download-url | 200 URL GET temporária com disposition attachment do original, somente ready |

URLs de partes e mídia expiram em 15 min; assinaturas usam hostname externo alcançável pelo cliente, sem reescrever hostname após assinar. Proxy CORS local permite origens configuradas e restringe métodos/cabeçalhos, expondo ETag/checksum necessários. Storage precisa validar checksum suportado; worker verifica SHA-256 completo antes de ready. O upload recebido pode estar `completed` enquanto validação de conteúdo está `processing`; falha de hash ou formato resulta em `failed`.

### Authorization Matrix

| Ação | Dono autenticado | Outro usuário | Anônimo |
|---|---|---|---|
| Iniciar upload | permitido no próprio canal | n/a | 401 |
| Consultar/retomar/concluir/cancelar rascunho | permitido | 404 | 401 |
| URLs de reprodução, thumbnail e download | somente ready | 404 | 401 |

404 oculta existência para outro usuário. URLs emitidas são credenciais temporárias transferíveis até expirarem; nenhuma revogação imediata é prometida. Sem publicação nesta fase.

### Error Catalog

| Código | HTTP | Condição |
|---|---:|---|
| INVALID_REQUEST | 400 | payload, parte, checksum ou formato de ID inválido |
| UNAUTHORIZED | 401 | JWT ausente/inválido |
| VIDEO_NOT_FOUND | 404 | vídeo/sessão inexistente ou de outro canal |
| UPLOAD_CONFLICT | 409 | estado, idempotência ou operação concorrente incompatível |
| UPLOAD_EXPIRED | 410 | sessão expirada |
| FILE_TOO_LARGE | 413 | tamanho acima do limite |
| QUOTA_EXCEEDED | 429 | cota/sessões ou rate limit excedido |
| MEDIA_NOT_READY | 409 | mídia ainda não pronta ou falhou |
| STORAGE_UNAVAILABLE / QUEUE_UNAVAILABLE | 503 | dependência indisponível, conforme operação |

Erros de processamento `INVALID_MEDIA`, `CHECKSUM_MISMATCH`, `PROCESSING_TIMEOUT`, `PROCESSING_FAILED` ficam no estado sanitizado; falhas internas não expõem caminhos, credenciais ou URLs. O filtro existente deve ser estendido sem mudar seu envelope.

### Events/Messages

`video.upload.completed.v1`: `{eventId, videoId, generation, correlationId, occurredAt, schemaVersion: 1}`; não contém URLs, credenciais nem metadados privados. Criado transacionalmente com completed/queued. Publicador usa exchange e fila duráveis, mensagem persistente, mandatory, confirmações e retoma outbox; publicação pode duplicar. Consumidor com prefetch 1 adquire lease CAS, processa com arquivos por geração/tentativa, grava resultado apenas se token válido e dá ack depois do commit. Redelivery após commit é no-op com ack. Falhas transitórias seguem limites das decisões; falhas permanentes e esgotadas vão a fila de falhas observável. Reconciliador varre outbox, objetos concluídos sem commit, jobs com lease vencido, sessões expiradas e artefatos órfãos; aplicar retenção antes de excluir. Medir idade/profundidade de fila, retries e erros por correlação sem dados sensíveis.

## Dependency Map

`SI-03.1 → SI-03.2 → SI-03.3 → SI-03.4 → SI-03.5 → SI-03.6 → SI-03.7`. Todos dependem do fechamento da task 01. A ordem é conservadora e respeita o [backlog](../../../markdowns/tasks/README.md).

## Step Implementations

### SI-03.1 — Infraestrutura e configuração
Depende: task 01. Completar MinIO privado e RabbitMQ já iniciados, criar base isolada do worker usando a imagem de diagnóstico após análise/aceitação de licenças, configuração validada no Compose, persistência, healthchecks e proxy CORS que restrinja métodos/cabeçalhos e preserve assinatura/hostname externo; consumo efetivo no SI-03.5. Aceite: serviços prontos, persistentes e acessíveis pelos DNS apropriados. Testes: bucket privado, multipart e URL assinada via proxy externo, fila real, preflight permitido/negado e reinício.

### SI-03.2 — Modelo e persistência
Depende: SI-03.1. Implementar tabelas, restrições, migrations, IDs e transições CAS conforme Data Model. Aceite: propriedade e unicidade garantidas, estados independentes. Testes: unidade de transições/colisões; PostgreSQL real migration up/down, concorrência e rollback.

### SI-03.3 — Upload retomável
Depende: SI-03.2. Implementar contratos, cotas, identidade e multipart, reconciliação de conclusão e limpeza. Aceite: bytes fora da API e outbox atômica, sessões repetíveis e isoladas. Testes: MinIO real (paginação, partes, checksum e cancelamento), E2E autorização/concorrência, falha entre storage e banco; teste separado próximo de 10.000.000.000 bytes com recursos e resultados registrados.

### SI-03.4 — Outbox, fila e reconciliação
Depende: SI-03.3. Implementar publicação confirmada, roteamento obrigatório, retries, fila de falhas, leases e métricas. Aceite: entrega ao menos uma vez sem efeito duplicado ou job perdido nas falhas testadas. Testes: PostgreSQL/RabbitMQ reais, mensagens não roteadas, quedas antes/depois de confirm e ack, lease expirado, retry esgotado.

### SI-03.5 — Worker de mídia
Depende: SI-03.4. Implementar worker com ffprobe/FFmpeg, hash, limites, validação e saída versionada. Aceite: apenas saída válida atual chega a ready; limpeza de temporários. Testes reais: vídeo válido, sem áudio, inválido, hash divergente, timeout, disco cheio, queda e tentativa obsoleta; medir mídia grande separadamente.

### SI-03.6 — Reprodução e download
Depende: SI-03.5. Implementar URLs temporárias e documentação OpenAPI/diagrama, conforme matriz. Aceite: original baixável e derivado reproduzível com Range para proprietário; nenhuma disponibilidade pública prematura. Testes E2E de autorização/estado, GET real, 206/Content-Range, Range inválido, expiração, download íntegro e seek em player.

### SI-03.7 — Validação e operação
Depende: SI-03.6. Executar fluxo integrado, suites completas, typecheck e lint no container; testar backup/restauração, limpeza e runbooks; atualizar docs, diagrama e progresso. Aceite: critérios do desafio comprovados com evidências, inclusive capacidade, metas de reprodução e custos por cenário; distinguir testes locais de CDN/produção. Testes: falhas e reinícios, métricas em redes/dispositivos representativos e benchmark próximo de 10.000.000.000 bytes. Ausência de ambiente impede declarar aceite concluído.

## Deliverables

Decisões, contexto, validação clean, referências verificadas, plano e progresso; API NestJS e OpenAPI; migrations e testes; Compose com storage/fila/worker; worker e testes; documentação de operação e arquitetura. Produção em nuvem não é requisito de deploy desta fase.
