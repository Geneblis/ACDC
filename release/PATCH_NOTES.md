# Histórico de versões

## 0.1.0

Primeira versão.

### Adicionado
- Botão no canto superior direito do SEI, com o número de pendências, que abre o painel. Aparece também na tela de login.
- **Alertas:** contratos vencidos ou a vencer, documentos vencidos ou pendentes e novos aditivos na árvore do processo, por gravidade, com e-mail pronto.
- **Novos:** processos de contrato que ninguém da unidade abriu ou que você ainda não abriu.
- **Inventário:** 24 campos, busca, filtros, histórico de valor, CNPJ e ciclos, e trilha de auditoria.
- **Fila A:** novas contratações por etapa, com promoção para o Inventário.
- **Fila B:** renovações com checklist de 11 documentos, ordem de assinaturas e termo aditivo.
- **Ajustes:** cadastro de setores e limites de vigência, com aviso enquanto não houver setor.
- **Dados:** exportação para Excel e CSV, backup e botão para apagar tudo.
- Atalhos para o processo, os andamentos, os dados do processo, o contrato ou último aditivo e os documentos.
- Leitura da tela e de PDFs, com conferência antes de salvar.
- Marcação por cores na lista de processos do SEI.
- Mudança automática para "Em renovação" a 90 dias do término.
- Reconhecimento automático do endereço do SEI.

### Segurança e privacidade
- Dados guardados só no banco de dados do navegador (IndexedDB), sem envio externo.
- Mensagens da página validadas, e só o SEI reconhecido é aceito.
- Backups importados verificados campo a campo, sem reescrever a trilha de auditoria.
- Planilhas CSV protegidas contra fórmulas vindas dos dados.
