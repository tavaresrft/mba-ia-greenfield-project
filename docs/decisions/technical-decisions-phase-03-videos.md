---
scope_type: phase
related_phases: [3]
status: provisional
date: 2026-11-25
scope_description: "Upload, processamento e acesso privado a vídeos"
---
# Decisões técnicas — Fase 03

Fontes: [plano](../project-plan.md#fase-03--upload-e-processamento-de-vídeos), [desafio](../markdowns/build.md), [pesquisa](../../markdowns/research/decisao-stack-streaming.md) e [backlog](../../markdowns/tasks/README.md). Valores sem origem explícita abaixo são decisões provisórias do MVP, sujeitos a validação, não requisitos históricos.

## TD-01 — Upload e storage
Multipart direto para S3 privado em produção e MinIO local, em vez de passar bytes pela API: retoma partes e isola a capacidade da API, ao custo de sessões, CORS e reconciliação. Limite escolhido: 10 GB decimais = 10.000.000.000 bytes inclusive; partes de 16 MiB, última menor, total máximo 597 partes. Declaração de tamanho é verificada contra objeto concluído. Título de 1–200 caracteres; aceitam-se contêineres MP4, MOV e WebM com vídeo, até 4 horas, resolução máxima 3840×2160; MIME e extensão não comprovam formato. Sem áudio é aceito. ffprobe valida conteúdo após upload. Um SHA-256 completo informado pelo cliente identifica o arquivo na retomada; checksums de partes conferem transporte, mas compatibilidade real S3/MinIO deve ser testada, sem tratar ETag multipart como hash. Divergência aborta a sessão. Calcular hash pode custar tempo no cliente. Não prometer integridade de objeto completo sem verificação efetiva pelo worker. [S3 multipart](https://docs.aws.amazon.com/AmazonS3/latest/userguide/mpuoverview.html).

## TD-02 — Fila e recuperação
RabbitMQ em vez de processamento síncrono ou fila em memória: jobs duráveis e isolamento do worker, mas entrega ao menos uma vez e complexidade operacional. Outbox na mesma transação da conclusão; publisher confirms e mandatory/retorno, mensagem persistente e fila durável; ack manual somente após persistência. Confirm não é ack de processamento. Três tentativas totais, backoff 30 s e 5 min; erro permanente vai a estado failed e fila de falhas. Lease renovável de 5 min com fencing por geração e reconciliação periódica; idempotência e chaves por tentativa impedem resultado obsoleto sobrescrever o atual. Retentativa manual gera nova geração auditável. [RabbitMQ confirms](https://www.rabbitmq.com/docs/confirms).

## TD-03 — Processamento e entrega
Worker isolado FFmpeg/ffprobe, em vez de codificar na API: validar entrada e gerar MP4 H.264/AAC, yuv420p, até 1080p sem upscale, CRF 23, preset medium, áudio AAC 128 kb/s quando presente, faststart e thumbnail JPEG em 10% da duração limitada a 30 s; entradas curtas usam frame disponível. Limites configuráveis de tempo, CPU, memória e disco; execução sem shell e sem privilégios, verificar codecs/licenças. Derivado validado antes de ready. MP4 progressivo e Range em vez de HLS: simplicidade, sem adaptação de bitrate. Medir compatibilidade e redes; meta provisória de primeiro quadro p95 < 3 s e pausas < 1% do tempo de reprodução em rede de 10 Mb/s, arquivo/cliente/cache definidos no ensaio. Não há benchmark ainda. Produção AWS/CloudFront é referência sujeita a decisão posterior, sem deploy aprovado.

## TD-04 — Identidade, acesso e ciclo
UUID interno; identificador público aleatório de 128 bits codificado base64url, índice único e até cinco novas tentativas de colisão. URL identifica, não autoriza. Em Fase 03, somente dono autenticado acessa rascunho, metadados e mídia pronta; nenhum acesso anônimo até publicação/visibilidade das fases 04–05. Download entrega o **original**, streaming o MP4 derivado; retenção do original enquanto o vídeo existir. URLs assinadas locais duram 15 minutos; revogação de autorização não revoga URL já emitida: acesso residual até 15 minutos mais tolerância de relógio/origem. Não registrar URLs em logs. CDN futura precisa de controle equivalente e teste próprio.

Estados independentes e transições condicionais estão no [plano](../phases/phase-03-videos/phase-03-videos.md). Sessões expiram após 24 h de inatividade; limpeza em até 1 h após expiração, com reconciliação de objetos órfãos após 24 h de carência. Cota provisória por canal: 3 sessões ativas e 30 GiB de originais/sessões reservados; rejeitar antes de criar sessão. Operação de cleanup e backoff não garantem prazo durante indisponibilidade. Nenhuma dessas escolhas comprova custos ou capacidade em produção.

## Decisões do questionário

As respostas do usuário constam em [decisões do projeto](../phases/phase-03-videos/decisoes-pendentes.md). Para CORS, foi escolhido um proxy local com restrição de métodos e cabeçalhos, preservando a assinatura S3; sua implementação e validação externa ainda estão pendentes. Para o worker, foi escolhida a imagem de diagnóstico após análise e aceitação das licenças, ainda pendentes. As decisões das fases posteriores não antecipam sua implementação.


## Respostas do questionário

As escolhas confirmadas estão consolidadas em [decisões pendentes respondidas](../phases/phase-03-videos/decisoes-pendentes.md) e no [backlog](../../markdowns/tasks/README.md). O worker usa a imagem de diagnóstico atual como base após análise e aceitação de licenças; isso não equivale a licença de redistribuição aprovada. CORS local será aplicado por proxy. A resposta para produção mantém MinIO como opção a considerar e avalia S3 privado/CDN autorizada na fase 07; nenhuma integração de nuvem é requisito da Fase 03.
