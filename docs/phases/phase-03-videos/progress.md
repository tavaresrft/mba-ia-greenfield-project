# Progresso — Fase 03

SI-03.1 possui implementação parcial; nenhuma SI foi concluída. Planejamento validado; ver [validation.md](validation.md) para bloqueios e [context.md](context.md) para baseline.

| SI | Estado | Evidência inicial |
|---|---|---|
| SI-03.1 | parcial | MinIO e RabbitMQ configurados; worker, integração e testes pendentes |
| SI-03.2 | parcial | regras puras de estados adicionadas; persistência, migration e concorrência ainda faltam |
| SI-03.3 | bloqueado | depende de SI-03.2 |
| SI-03.4 | bloqueado | depende de SI-03.3 |
| SI-03.5 | bloqueado | depende de SI-03.4 |
| SI-03.6 | bloqueado | depende de SI-03.5 |
| SI-03.7 | bloqueado | depende de SI-03.6 |

Para cada SI registrar commit/diff, comandos, versões, ambiente, resultado, testes não executados e motivo; atualizar contexto e validação se contratos mudarem.

Em 26/11, Context7 foi consultado parcialmente por MCP público; ver [library-refs.md](library-refs.md). Na ocasião, SI-03.1 continuava bloqueado pela validação dirty e versões/compatibilidade pendentes.

Consulta complementar Context7: NestJS linha 11, TypeORM 0.3.28, RabbitMQ 4.2.9, FFmpeg e Compose; evidências e limites em `library-refs.md`. As versões finais de imagens e AMQP e a verificação de compatibilidade permanecem pendentes. Na ocasião, a task 02 não havia sido iniciada.

## Infraestrutura local — atualização de imagens

`compose.yaml` inclui MinIO compilado a partir do código oficial fixado por commit (`Dockerfile.minio`), RabbitMQ 4.2.9 com volumes e healthchecks e perfil `tools` com FFmpeg 7.1. Em verificação local, `docker compose config --quiet` passou; `docker compose up -d minio rabbitmq` iniciou ambos, `rabbitmq-diagnostics -q check_running` passou e MinIO `/minio/health/ready` retornou HTTP 200. A imagem MinIO usada foi construída anteriormente; a receita versionada ainda precisa de build limpo. O serviço `media-tools` é um comando de diagnóstico, não um consumidor. A imagem FFmpeg foi compilada com `--enable-nonfree` e não foi aprovada para distribuição. Na ocasião faltavam bucket privado, CORS, configurações tipadas, URLs externas, testes reais multipart, persistência após reinício e worker; veja a atualização seguinte para bucket e CORS. A task 02 permanece aberta.

Configuração MinIO: `minio-init` cria bucket sem política e falha se já existir política; CORS local restringe origens, mas a versão permite métodos/cabeçalhos amplos. Inicialização repetida passou, GET anônimo do bucket retornou 403 e preflight PUT autorizado retornou 204. Persistem URLs assinadas na aplicação, testes multipart/Range, worker e validação de integração. Ver `nestjs-project/MINIO.md`.

A validação do planejamento foi revista para distinguir decisões essenciais de testes de implementação e requisitos de entrega; ver [validation.md](validation.md). Não há requisito de integração com AWS para o aceite local.

SI-03.2 iniciado: `docker compose exec -T nestjs-api npm test -- --runInBand videos/video-states.spec.ts` passou (2 testes). As regras puras ainda não implementam controle de concorrência, reprocessamento por geração ou persistência; a task 03 não está concluída.

SI-03.2 — continuação: entidades `videos`, `upload_sessions`, `video_outbox` e `processing_jobs`, módulo e repositório iniciais; migration gerada por TypeORM aplicada, revertida e reaplicada no banco isolado `streamtube_videos_task03`. `npm test -- --runInBand videos` passou (3 testes) e `npx tsc --noEmit` passou. Concorrência entre completar e cancelar foi exercitada. Permanecem testes de colisão, rollback atômico, constraints e suíte completa; transições de processamento, idempotência e lease/fencing ainda não estão implementadas. SI permanece parcial. Stack local ativa; banco de teste isolado mantido para continuação.

SI-03.3 iniciado: `multipart-storage.ts` oferece inicialização, assinatura de partes com SHA-256, paginação de partes, conclusão, consulta do objeto e cancelamento, com endpoints interno e público separados. `docker compose exec -T nestjs-api npm test -- --runInBand videos/multipart-storage.integration-spec.ts` passou no MinIO local para uma parte pequena, assinatura usando hostname interno e checksum; objeto de teste removido. `npx tsc --noEmit` passou antes de adicionar o teste. Esse teste não comprova URLs acessíveis pelo host, arquivos de 10 GiB, retomada, autorização ou concorrência. O adaptador ainda não está conectado à API; task 04 permanece incompleta e depende de fechar idempotência, reconciliação, endpoints e segurança.


Atualização das respostas: entidade e nova migration limitam sessões a 10.000.000.000 bytes; assinatura de partes passou a 900 segundos. Migration ainda precisa ser aplicada e verificada; endpoints, proxy CORS, worker e demais itens das tasks permanecem pendentes.

## Isolamento da suíte de migrations — 27/11

A suíte `migrations.integration-spec.ts` passou a criar um banco PostgreSQL exclusivo com nome aleatório, fechar conexões e removê-lo no teardown. Ela aplica as duas migrations de contas, reverte a última e a reaplica, verificando o histórico. `docker compose exec -T nestjs-api npm test -- --runInBand database/migrations.integration-spec.ts` passou duas vezes (3 testes em cada execução); `docker compose exec -T nestjs-api npx tsc --noEmit` passou. Ainda faltam os cenários de resíduos e constraints, execuções concorrentes, controle de alterações no banco externo e as suítes completa e E2E; a task 09 permanece aberta.

Task 03: o Compose agora configura `DB_HOST=db` na API. A migration `LimitVideoUploadToDecimal10GB1795800000000` foi aplicada no banco isolado `streamtube_videos_task03`; os testes `video-states.spec.ts` e `videos.repository.integration-spec.ts` passaram (2 suítes, 3 testes). A task continua parcial: faltam implementar e verificar idempotência completa, transições de processamento com lease/fencing e os demais cenários de constraints, colisão e rollback.

Task 05 iniciada: `OutboxPublisher.publishNext()` seleciona evento pendente com lock `SKIP LOCKED`, declara exchange e filas duráveis, publica mensagem persistente com `mandatory` e aguarda confirmação antes de marcar publicada. Falha ou retorno desfaz a transação; queda após confirmação e antes do commit pode gerar duplicata. `npx tsc --noEmit` passou no container. Ainda faltam agendamento do publicador, testes de integração RabbitMQ/PostgreSQL e falhas, consumidor, retry, lease/fencing, reconciliação e métricas. Não há fluxo completo até a task 04 concluir upload validado.

Task 06 iniciada: `worker/media-processor.ts` calcula SHA-256, inspeciona mídia com ffprobe e executa FFmpeg sem shell com os parâmetros escolhidos para vídeo e thumbnail. `npx tsc --noEmit` passou no container. Este código ainda não foi validado com mídia real nem integrado a storage, fila, leases ou processo consumidor; limpeza, validação dos artefatos, retries e testes de falhas continuam pendentes. Não marcar a task como concluída.

Task 07 iniciada: endpoints de URL de reprodução, thumbnail e download verificam proprietário por canal e estado ready; URLs assinadas expiram em 900 segundos. O proxy foi ajustado para aceitar requisições sem Origin e sua configuração foi validada. `npx tsc --noEmit` passou. Ainda faltam testes de autorização, URLs e Range com MinIO, documentação OpenAPI completa e fluxo integrado com worker; não declarar a task concluída.

## Task 08 — verificação parcial em 27/11

No container `nestjs-api`, com `DB_HOST=db`, banco isolado `streamtube_videos_task03` e segredos JWT exclusivos de teste, `npm test -- --runInBand` passou (26 suítes, 149 testes) e `npm run test:e2e -- --runInBand` passou (3 suítes, 52 testes). Os E2E existentes não cobrem o fluxo de vídeo. A primeira execução, sem variáveis JWT, falhou por ausência do segredo; a repetição configurada passou. `npm run lint -- --no-fix` falhou com 345 erros e 40 avisos; inclui código existente e alterações recentes. TypeScript passou nas verificações anteriores das tasks 05–07.

O fluxo integrado de vídeo, cenários de falha, URLs/Range, worker, limpeza, reconciliação, ensaio próximo de 10 GB e métricas de reprodução não foram executados: as implementações das tasks 02–07 estão parciais. A Definition of Done e a task 08 permanecem abertas. Não há evidência de capacidade nem de metas de desempenho.

Task 09: a suíte isolada agora verifica constraints e simula enum residual, confirma rollback do histórico, remove o resíduo e reaplica a migration. Passou uma execução isolada e duas execuções simultâneas (5 testes em cada). A suíte completa e E2E passaram na verificação anterior à alteração. Ainda falta comprovar a preservação de banco externo de controle, exercitar falha de setup/teardown e repetir suíte completa e E2E após a alteração; task permanece aberta.

Fase 04/task 10 iniciada: adicionada migration de categorias, descrição, visibilidade e data de publicação, com restrição para publicar apenas vídeo pronto com título e categoria; endpoints iniciais de publicação e despublicação restringem ao dono. A migration e endpoints ainda precisam ser testados; faltam edição, thumbnail personalizada, painel e página pública. As fases anteriores permanecem incompletas. Task 10 não está concluída.

Fase 05/task 11 iniciada: rotas públicas de detalhes e URLs temporárias aceitam apenas vídeos prontos públicos ou não listados; sugestões filtram vídeos públicos da mesma categoria. `npx tsc --noEmit` passou. A migration da fase 04 ainda precisa ser aplicada e o comportamento destas rotas verificado; faltam player/página, contagem e deduplicação de visualizações e testes de acesso. Task 11 continua aberta.

Fase 06/task 12 iniciada: migrations criam comentários, reações e inscrições com unicidade por usuário/item; endpoints autenticados de inscrição, cancelamento e listagem foram iniciados. Migrations de fases 04 e 06 aplicadas com sucesso no banco isolado `streamtube_videos_task03`. Comentários, reações, contagem, moderação, validações HTTP e testes continuam pendentes; não declarar task concluída.

Fase 07/task 13 iniciada: listagem pública adiciona busca parametrizada por título e canal, filtro por categoria e cursor por data de publicação e UUID. `npx tsc --noEmit` passou; a busca e a paginação ainda precisam de testes reais. Home, navegação, decisões de produção, backup/restauração e validação de fluxos permanecem pendentes. Task 13 não está concluída.

Task 14: `OutboxPublisher` possui agendamento sequencial de até 100 eventos por ciclo, com desligamento controlado e reintento após falha; fica habilitado apenas com `VIDEO_OUTBOX_ENABLED=true`. `npx tsc --noEmit` passou. Ainda faltam integração real e testes de falha do agendador, endpoints multipart e consumidor/worker para completar o desafio; este avanço não conclui a task.

Task 14 — publicador da outbox: teste de integração com PostgreSQL e RabbitMQ reais passou (4 testes), usando exchange e filas isoladas removidas no teardown. Cobriu confirmação e mensagem persistente, retorno sem rota mantendo pendente, indisponibilidade seguida de recuperação e disputa entre dois publicadores. A entrega permanece pelo menos uma vez: queda após confirm e antes do commit pode duplicar e exige consumidor idempotente, ainda pendente. O teste não cobre queda nessa janela nem encerra as demais partes da task 14.

Task 14: adicionados endpoints iniciais de upload autenticado com reserva de cota por canal, chave de idempotência, assinatura de partes, consulta, conclusão com reconciliação por tamanho e cancelamento. `npx tsc --noEmit` passou; testes de adaptador/repositório (2 testes) e de criação/idempotência/cancelamento com MinIO e PostgreSQL (1 teste) passaram. Ainda faltam E2E HTTP, testes de conclusão e corridas/falhas, expiração e cleanup, consumer/worker integrado, e demais critérios da task 14; não há evidência de fluxo completo.

Integração de worker: `Dockerfile.worker` e serviço `video-worker` no Compose; consumidor RabbitMQ com prefetch 1, acesso PostgreSQL/MinIO, lease renovável, fencing por token, persistência antes do ack e retry limitado. API habilita o polling da outbox no Compose. Imagem construída, worker temporário em fila/banco isolados iniciou e teste integrado com vídeo MP4 de 7.684 bytes passou, incluindo publicação da outbox, extração de metadados e gravação de derivado/thumbnail. Teste é opt-in (`RUN_WORKER_INTEGRATION=true`) e requer worker/fixture isolados. `npx tsc --noEmit` passou. Ainda faltam E2E pelo endpoint de upload, testes de falhas e recuperação, cleanup de artefatos órfãos, validação das licenças e ensaio de capacidade; não se declara a task 14 concluída.

Teste com amostra de 7.684 bytes: `RUN_WORKER_INTEGRATION=true ... npm test -- --runInBand videos/worker/worker.integration-spec.ts` passou (3 testes): processamento real com outbox/RabbitMQ/MinIO/PostgreSQL, checksum incorreto com estado failed sem derivados e ausência temporária do original seguida de recuperação na segunda tentativa após 30 s. `... videos/worker/upload-worker.integration-spec.ts` passou (1 teste): controller chamado diretamente, sessão, parte assinada enviada ao MinIO, conclusão, outbox e worker, com bytes do original conferidos. Worker/filas de teste isolados; worker temporário removido. Não é E2E HTTP, não cobre reinício ou esgotamento de tentativas e não comprova capacidade de 10 GB.

## Revisão dos critérios do build

Verificação posterior às integrações: `npx tsc --noEmit` passou; `npm test -- --runInBand` passou com 28 suítes e 156 testes, 2 suítes e 4 testes opt-in ignorados; `npm run test:e2e -- --runInBand` passou com 3 suítes e 52 testes, sem E2E de vídeo. `npm run lint -- --no-fix` falhou com 925 erros e 83 avisos. Comandos executados no container da API com banco isolado e segredos JWT de teste. Worker com arquivo pequeno foi testado separadamente; upload HTTP completo, Range, falhas adicionais e capacidade de 10 GB não estão comprovados. O repositório está em `main` e não há `dev` local/remota listada; não houve commit nesta verificação. `nestjs-project/CLAUDE.md` ainda descreve o worker como inexistente e precisa ser atualizado. Portabilidade MCP PostgreSQL e consultas de versões continuam sujeitas às limitações registradas em `library-refs.md`. Logo, os critérios do build ainda não estão integralmente satisfeitos.

Correção após comparação com `upstream/dev`: executado `npm run lint` com correção automática; persistiram 459 erros e 83 avisos. TypeScript passou após formatação. Foram instalados `@types/amqplib` e `@types/pg` e o publicador/worker passaram a usar imports tipados; é necessário repetir lint e testes após essas alterações. Fluxo E2E HTTP de vídeo e capacidade de 10 GB continuam sem comprovação. Nenhum aceite final foi declarado.

Continuação das correções: consultas de upload receberam tipos explícitos; os testes de upload e outbox passaram (2 suítes, 5 testes), e o TypeScript passou. Após `npm run lint`, permanecem 296 erros e 73 avisos; a correção de lint e o aceite completo do desafio continuam pendentes.
