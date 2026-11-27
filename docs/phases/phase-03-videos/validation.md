# Validação do planejamento — Fase 03

## Revisão das fontes e contratos

Foram comparados [build.md](../../markdowns/build.md), [plano do projeto](../../project-plan.md), código atual, [decisões](../../decisions/technical-decisions-phase-03-videos.md), [contexto](context.md), [plano da fase](phase-03-videos.md) e [respostas do questionário](decisoes-pendentes.md). As escolhas confirmadas foram incorporadas aos contratos e às tasks; não permanecem decisões essenciais pendentes para executar a Fase 03.

Contratos: limite 10.000.000.000 bytes; contêineres MP4/MOV/WebM, duração até 4 h, resolução até 3840×2160, áudio opcional; SHA-256 integral e checksums por parte; três tentativas com intervalos de 30 s e 5 min; sessão expira em 24 h e limpeza é tentada em uma hora quando disponível; cota de três sessões ativas e 30 GiB por canal; proprietário autenticado, download do original e playback do derivado; TTL de URL assinada 15 min; CORS restrito por proxy local; imagem de diagnóstico como base do worker condicionada à análise e aceitação das licenças; parâmetros de codificação e metas de reprodução registrados nas decisões. Fases posteriores têm tasks próprias e não bloqueiam a Fase 03.

## Condições e limites

- Context7 e versões: evidências e limitações em [library-refs.md](library-refs.md); consultar documentação específica por versão para bibliotecas ainda não cobertas.
- MinIO é o storage de desenvolvimento e deve ser testado localmente; não se afirma compatibilidade de produção sem ambiente real. Avaliar S3/CDN e considerar MinIO na task de produção da fase 07.
- A imagem escolhida não tem licença de redistribuição presumida. Registrar análise de licença antes de distribuir; isso não impede execução local controlada.
- Há histórico de implementação anterior ao fechamento do planejamento em [progress.md](progress.md); revisar e validar cada mudança no SI correspondente.
- A branch `dev` não estava disponível no baseline. Preservar alterações e resolver origem de branch antes de commits; não commitar em `main`.
- A suíte de migrations foi isolada em banco descartável e passou duas execuções; a task 09 ainda contém critérios de concorrência, resíduos e controle externo pendentes, sem bloquear o desenho da Fase 03.
- TypeScript passou na última verificação registrada; lint ainda tem falhas preexistentes. A Fase 03 não pode ser declarada concluída até a DoD inteira passar.

O plano contém Data Model, API Contracts, Authorization Matrix, Error Catalog, Events/Messages, Dependency Map, Deliverables, testes e critérios para cada SI. Infra e disponibilidade de ambiente são verificadas na implementação, não são escolhas pendentes de produto.

**Veredito do planejamento: clean.** Clean qualifica a suficiência do plano; não declara implementação ou aceite final concluídos.
