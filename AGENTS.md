# Instruções para Codex

Leia e aplique `CLAUDE.md` e, ao trabalhar no backend, `nestjs-project/CLAUDE.md`; consulte as regras pertinentes em `.claude/rules/`. Em caso de conflito, instruções explícitas de maior prioridade prevalecem. Preserve trabalho existente. O workflow e a situação dos MCPs estão em `docs/phases/phase-03-videos/codex-workflow.md`.

Para realizar as tasks levante a stack atual e faça os testes relevantes.
Não deixe de concluir a task por falta de integração com a stack levantada.
Qualquer implementação ou alteração deve estar de acordo com /home/romulo/projetos/full_cycle/mba-ia-greenfield-project/docs/markdowns/build.md
## Jev integration

The shared Jev adapter is available as `jev-decide`.

- Use it only for focused decisions: routing, classification, confidence gates, or reviewing a concrete output.
- Do not send secrets, credentials, private customer data, or whole repositories to Jev.
- Do not use it to generate code, prose, or a complete plan.
- Require `TYPESAFE_API_KEY` in the environment; never write the key to a file.
- If confidence is low, ask for review or use the normal Codex reasoning path.
