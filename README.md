# AC/DC — Assistente Cooperativo De Contratos

> **Cooper!** Gerir o SEI sem sofrer.

Extensão de código aberto para Chrome/Edge (Manifest V3) que transforma o SEI em um **dashboard dinâmico**, pensada para funcionar em qualquer órgão ou empresa que use o SEI. A ideia é simples: usar **apenas o plugin** para acompanhar processos, contratos e prazos, sem precisar navegar pelo SEI diretamente sempre que isso for possível.

---

## Sobre o nome

**AC/DC** significa **A**ssistente **C**ooperativo **D**e **C**ontratos. Para os íntimos, é o **Cooper!**: um assistente que trabalha junto com você para que nenhum prazo passe despercebido.

## Por que este projeto existe

O SEI é o sistema oficial, mas o dia a dia nele é cheio de tarefas repetitivas e cansativas: abrir processo por processo, procurar datas em documentos, controlar vigências em planilhas paralelas, lembrar de prazos de renovação, conferir certidões vencidas.

Este projeto nasceu para tornar essa rotina **o mais prazerosa possível**:

- **Um só lugar:** as informações mais chatas do SEI reunidas em um painel claro e organizado.
- **Prazos visíveis:** vigências, renovações e documentos com semáforo de alerta, antes que vençam.
- **Menos cliques:** ações frequentes a partir do painel, com links diretos para o documento certo no SEI quando ele for realmente necessário.
- **Intuitivo:** pensado para quem gere contratos, não para quem entende de sistemas.

## Visão do produto

O objetivo de longo prazo é que o plugin funcione como a **interface principal** de trabalho, com o SEI ficando em segundo plano como fonte de dados.

### Hoje (Release v0.1.0)
- Painel lateral (side panel) aberto sobre o SEI.
- **Alertas:** triagem ordenada por gravidade (VENCIDO, D-3, D-30, DOC_VENCIDO, D-60, D-90), geração de e-mail (`mailto:`) e cópia do texto do alerta.
- **Inventário:** lista com busca e filtro por status, semáforo de alerta, formulário com os 24 campos, validação de CNPJ e datas, aviso de limite de 60 meses (RN01) e trilha de auditoria imutável (GESTOR, FISCAL, VALOR, NATUREZA).
- **Fila A (novas contratações):** acompanhamento por etapas, Atestado de Capacidade Técnica (exclusivo Fila A — RN05), ordem obrigatória da PAD (RN06) e promoção para o Inventário (Ciclo 0).
- **Fila B (renovações):** checklist dos 11 documentos com status, validade e link SEI, etapas, ordem da PAD (RN06) e aplicação de Termo Aditivo (RN01/RN02/RN04).
- **Extração assistida:** em um processo já aberto no SEI, o botão "Extrair desta tela" encontra campos do contrato e apresenta os valores com seus trechos de origem para revisão antes de preencher o formulário.
- **Dados:** exportação CSV (Inventário, Fila A e Fila B) compatível com Excel, e backup/restauração em JSON.
- Integração visual básica com o SEI: botão flutuante de alerta e semáforo na tabela do Controle de Processos.
- Armazenamento 100% local no navegador.

### Próximos passos
- **Gestão de prazos de contratos extremamente intuitiva:** inventário de contratos, linha do tempo de vigência, aditivos e trava de 60 meses.
- **Fila A (novas contratações)** e **Fila B (renovações)** acompanhadas etapa por etapa.
- **Checklist de documentos** da contratada com validade e alerta de vencimento.
- **Exportação e backup** em CSV/XLSX/JSON.

### Futuro
- **Integração com planilhas** (Google Sheets, Excel ou similar) para sincronizar o inventário de contratos.
- **Notificações automáticas** quando prazos estiverem acabando (ex.: D-90, D-30, D-3), por e-mail, notificação do navegador ou outro canal.
- **Configuração por instituição:** endereço do SEI, setores, etapas e regras ajustáveis para qualquer órgão ou empresa.
- Dashboard cada vez mais completo, reduzindo ao máximo a necessidade de abrir o SEI diretamente.

## Princípios

- **Privacidade primeiro:** todo o processamento acontece localmente. Nenhum dado sai do navegador sem ação explícita do usuário.
- **O SEI continua sendo a fonte oficial:** o plugin lê e organiza; não substitui os atos formais feitos no SEI.
- **Simplicidade:** cada tela deve resolver um problema real com o menor número de cliques.
- **Código aberto:** qualquer pessoa pode usar, estudar, adaptar e contribuir.

## Como instalar

### Pela Release (recomendado)

1. Baixe `acdc-v0.1.0.zip` na página de *Releases* e extraia a pasta.
2. Abra `chrome://extensions` (ou `edge://extensions`).
3. Ative o **Modo do desenvolvedor**.
4. Clique em **Carregar sem compactação** e selecione a pasta extraída.
5. Faça login no SEI da sua instituição (atualmente configurado para `https://sei.pe.gov.br`) e clique no ícone da extensão para abrir o painel.

### Pelo código-fonte

Clone este repositório e siga os passos 2 a 5 acima selecionando a pasta do projeto.

## Estrutura do projeto

```
manifest.json
src/
  background/service_worker.js   controle do painel, badge e mensagens
  content/sei_content.js         integração com as páginas do SEI (botão de alerta, semáforo)
  content/sei_content.css
  sidepanel/                     interface do painel (Alertas, Inventário, Fila A, Fila B, Dados)
  lib/
    constants.js                 enums do domínio, 24 campos do inventário, checklists e etapas
    rulesEngine.js               regras RN01–RN06 (puras e testáveis)
    contratos.js                 operações de contrato, aditivo, Fila A/B e promoção
    exportar.js                  exportação CSV e geração de e-mail de alerta
    dates.js, cnpj.js            utilitários
    extractors.js                extração por regex de textos do SEI
    storage.js                   chrome.storage.local + log de auditoria somente de inclusão
vendor/                          (futuro) pdf.js para leitura de PDFs
```

Os requisitos detalhados estão em [documento_de_requisitos_addon_sei_pe_gerad_age_pe.md](documento_de_requisitos_addon_sei_pe_gerad_age_pe.md).

## Status e próximos planos

Versão inicial instalável (**v0.1.0**). Itens deixados para as próximas versões:

- RF03: links diretos (pesquisa rápida)
- RF04: demais extratores, leitura de PDF (`vendor/pdf.js`) e detecção automática de novos documentos
- Exportação nativa `.XLSX` (hoje exporta `.CSV` compatível com Excel)
- Configuração editável por instituição (endereço do SEI, setores, etapas e regras)
- Testes unitários automatizados (`node --test`)
- Integrações com Google Sheets / Excel e notificações automáticas de prazo

## Como contribuir

Contribuições são bem-vindas: sugestões de funcionalidades, relatos de problemas, melhorias de interface ou código.

1. Abra uma *issue* descrevendo a ideia ou o problema.
2. Faça um *fork*, crie uma branch e envie um *pull request*.

Se você usa o SEI no dia a dia, sua opinião sobre o que é mais chato de fazer nele é a contribuição mais valiosa.

## Licença

Distribuído sob a licença [MIT](LICENSE).

> Projeto independente, sem vínculo oficial com os mantenedores do SEI.
