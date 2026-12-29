# Documento de Especificação de Requisitos (DRS)
## Extensão Chrome (Addon) — Gestão de Contratos GERAD / AGE-PE no SEI-PE

* **Tipo de Sistema:** Extensão de Navegador Google Chrome / Edge (Manifest V3) com processamento 100% local (sem dependência de API oficial da ATI).
* **Modo de Operação:** Autenticação passiva aproveitando a sessão ativa do usuário logado no **SEI-PE Produção**.
* **Origem / Unidade:** GERAD (Gerência de Administração / Contratos — AGE/PE).
* **Base Normativa:** Lei nº 13.303/2016, Estatuto Social da AGE/PE e Regulamento de Contratações da AGE/PE (2021).
* **Escopo:** Contempla **todos os Requerimentos Máximos** definidos pela GERAD (Inventário Geral com 24 campos, Fila A, Fila B, Checklist dos 11 documentos, Marcos de Etapa/Alçada, Log Imutável e Regras de Negócio RN01–RN06).

---

## 1. Visão Geral e Premissas de Operação no SEI-PE

O Addon tem como objetivo transformar o navegador do servidor em uma central completa de gestão contratual integrada visualmente ao SEI-PE, extraindo informações diretamente das páginas HTML e PDFs abertos na sessão do usuário, **sem armazenar senhas** e **sem disparar acessos automáticos indevidos**.

### Premissas de Segurança Operacional
1. **Zero abertura automática de processos não lidos (em vermelho):** O Addon nunca clicará automaticamente em processos com status não visualizado, evitando o registro indevido de recebimento formal no histórico do SEI em nome do servidor.
2. **Armazenamento 100% Local:** Todos os dados extraídos ficam salvos no `chrome.storage.local` / `IndexedDB` do navegador do usuário, sem envio de documentos restritos para servidores externos ou APIs de terceiros (conformidade com a LGPD).
3. **Navegação Direta Assistida:** Para cada pendência ou dado faltante, o Addon oferece botões que levam o usuário diretamente à tela/iframe exato do SEI-PE onde a informação pode ser lida e capturada em um clique.

---

## 2. Requisitos Funcionais (RF) — Funcionalidades e Características

### RF01 — Integração Passiva com a Sessão do SEI-PE
* **Descrição:** O Addon deve operar exclusivamente quando o usuário estiver logado no domínio do SEI-PE (`*://sei.pe.gov.br/*`).
* **Características:**
  * **RF01.1:** Detectar automaticamente a sessão ativa do servidor sem solicitar login ou senha dentro da extensão.
  * **RF01.2:** Injetar um painel lateral fixo (*Chrome Side Panel*) e badges visuais diretamente na tabela de *Controle de Processos* do SEI.
  * **RF01.3:** Identificar automaticamente o usuário logado e a unidade ativa no cabeçalho do SEI para registrar na trilha de auditoria local.

### RF02 — Botão Global de Alerta de Documentos e Contratos Fora do Prazo
* **Descrição:** Central de urgências acessível a qualquer momento na barra superior do SEI e no Side Panel, indicando imediatamente tudo o que está vencido ou prestes a vencer.
* **Características:**
  * **RF02.1 (Botão Pulsante/Contador):** Exibir um botão de destaque com contador numérico (ex.: `⚠ 5 Fora do Prazo / Críticos`) sempre que houver:
    * Contratos vencidos ou nos marcos críticos **D-3**, **D-30** e **D-90** (ou **D-60** no 5º ano).
    * Qualquer um dos **11 documentos da contratada** (Fila B) com status **Vencido** ou **Pendente** próximo ao prazo.
  * **RF02.2 (Painel de Triagem Rápida):** Ao clicar no botão, abrir uma lista ordenada por gravidade (Vencidos > D-3 > D-30 > Documentos Vencidos > D-60/D-90), exibindo: Nº do Contrato, Fornecedor, Tipo de Pendência, Dias em Atraso/Restantes e **botões de ação direta**.
  * **RF02.3 (Semáforo na Caixa de Entrada):** Colorir/marcar visualmente as linhas correspondentes na tabela de *Controle de Processos* do SEI (Verde: > 90 dias; Amarelo: 30–90 dias; Vermelho: < 30 dias ou fora do prazo; Roxo/Preto: Trava de 5º Ano).

### RF03 — Botões de Navegação Direta para Extração no SEI-PE (Deep Links)
* **Descrição:** Cada registro de contrato ou alerta de pendência deve disponibilizar botões que redirecionam o usuário **diretamente** para a página ou aba exata do SEI-PE necessária para extrair ou conferir a informação.
* **Características (Botões Obrigatórios por Contrato):**
  * **RF03.1 — Botão "Abrir Processo no SEI":** Abre diretamente a árvore completa do processo SEI correspondente em nova aba ou na aba ativa.
  * **RF03.2 — Botão "Ir para Andamentos (Data/Hora/Origem)":** Leva direto à tela de *Consultar Andamento* do processo para capturar data, hora, dia de recebimento e unidade remetente.
  * **RF03.3 — Botão "Ir para Dados do Processo (CNPJ / Interessados)":** Leva direto à tela de *Consultar/Alterar Processo* para extrair `Nº PROCESSO AGE`, `FORNECEDOR`, `CNPJMF`, `ESPECIFICAÇÃO` e `CONTATOS`.
  * **RF03.4 — Botão "Ir para Contrato / Último Aditivo":** Localiza na árvore do processo o documento mais recente classificado como *Contrato* ou *Termo Aditivo* e abre diretamente no `ifrVisualizacao` para extração de `OBJETO`, `VALOR`, `DATA CELEBRAÇÃO` e `VIGÊNCIA`.
  * **RF03.5 — Botão "Ir para Certidões / Documentos da Contratada":** Na Fila B, cada um dos 11 documentos obrigatórios (quando vinculado a um documento do SEI) possui um botão direto que abre o arquivo correspondente para conferência de validade.
  * **RF03.6 — Botão "Extrair desta Tela Agora":** Botão flutuante exibido quando o usuário está dentro de qualquer uma das telas acima, que executa o *scraping* da página atual e preenche automaticamente os campos correspondentes no formulário do Addon.

### RF04 — Motor de Web Scraping Local e Extração Assistida
* **Descrição:** Extração automática de texto das telas HTML do SEI e de arquivos PDF anexados, com validação humana em 1 clique.
* **Características:**
  * **RF04.1 (Leitura Passiva da Lista):** Ler os atributos `infraTooltipMostrar` da tabela de *Controle de Processos* para pré-identificar tipo de processo e especificação sem clicar nos processos.
  * **RF04.2 (Leitura de Documentos Internos HTML):** Extrair o texto do `ifrVisualizacao` e aplicar Regex para localizar: `CNPJ`, `Nº do Contrato`, `Cláusula do Objeto`, `Valor Global`, `Data de Assinatura` e `Cláusula de Vigência`.
  * **RF04.3 (Leitura de Anexos PDF):** Utilizar biblioteca local (`PDF.js`) embutida na extensão para extrair texto de contratos e certidões em PDF diretamente na memória do navegador.
  * **RF04.4 (Validação Assistida):** Exibir o trecho exato do documento onde a data de vigência ou valor foi encontrado, permitindo ao usuário confirmar ou ajustar o dado antes de salvar.
  * **RF04.5 (Detecção de Novos Aditivos):** Ao abrir um processo monitorado, varrer a árvore (`ifrArvore`) e alertar se houver um novo documento contendo *"Aditivo"*, *"Apostilamento"* ou *"Designação de Gestor/Fiscal"* ainda não registrado.

### RF05 — Módulo 1: Inventário Geral de Contratos
* **Descrição:** Cadastro mestre contendo contratos vigentes, aditados e encerrados, contemplando integralmente os **24 campos base da GERAD** + tabela auxiliar de **Natureza de Despesas**.
* **Características:**
  * **RF05.1:** Exibir formulário organizado nas seções: *Identificação*, *Fornecedor e Objeto*, *Financeiro e Orçamentário*, *Vigência e Prazos*, *Governança*, *Publicidade* e *Geral*.
  * **RF05.2:** Permitir vincular **1 ou N Naturezas de Despesas** (código + descrição) por contrato (relação 1:N).
  * **RF05.3:** Validar matematicamente o dígito verificador do `CNPJMF` (14 dígitos) e manter histórico em caso de alteração/cisão empresarial.
  * **RF05.4:** Manter histórico estruturado de `OBJETO ADITADO` (nº TA, data e resumo) e histórico de `VALOR` (reajustes e repactuações).
  * **RF05.5:** Filtros combinados por `STATUS`, `SETOR RESPONSÁVEL`, `GESTOR`, `ALERTA`, `MODALIDADE` e busca textual livre.

### RF06 — Módulo 2: Fila A — Novas Contratações (Fluxo de Formalização)
* **Descrição:** Gestão passo a passo de novos processos de contratação desde a abertura até a publicação no DOE-PE.
* **Características:**
  * **RF06.1 (Etapas do Fluxo):** Controlar data de início, conclusão, responsável e link direto do documento SEI para cada etapa:
    1. Abertura do Processo
    2. Solicitação de Compra (SC) — *Setor Responsável*
    3. Termo de Referência (TR) — *Setor Responsável*
    4. Pesquisa de Preços / Mapa de Vantajosidade / Planilha Orçamentária — *Exclusivo GERAD*
    5. Declaração de Disponibilidade Orçamentária (DDO) — *GPLAD/SUFIN*
    6. Enquadramento
    7. PAD (Pedido de Autorização de Despesa) — *com trava de alçada RN06*
    8. Parecer Jurídico e Despacho de Saneamento — *ASJUR/SUJUR*
    9. Seleção de Fornecedor (CPL) — *incluindo checklist de Atestado de Capacidade Técnica (exclusivo desta fila — RN05)*
    10. Assinatura do Instrumento
    11. Publicação / Registro Oficial no DOE-PE — *ASJUR*
  * **RF06.2 (Promoção para o Inventário):** Ao concluir a publicação no DOE-PE, permitir converter o registro da Fila A automaticamente em um contrato `Vigente` no Inventário Geral (Ciclo 0 — 12m Inicial).

### RF07 — Módulo 3: Fila B — Renovação Contratual (Fluxo de Aditivos)
* **Descrição:** Gestão de prorrogações contratuais acionada automaticamente pela régua de alertas ou manualmente (desde que respeite a trava de 60 meses).
* **Características:**
  * **RF07.1 (Checklist Obrigatório dos 11 Documentos da Contratada):** Controlar individualmente cada documento com **Status** (`Pendente`, `Em análise`, `Válido`, `Vencido`), **Data de Validade** (para alimentar o botão de fora do prazo) e **Botão de Link Direto para o documento no SEI**:
    1. Carta de anuência, manifestando interesse na renovação contratual;
    2. Procuração, quando aplicável, para comprovar os poderes de representação do signatário;
    3. Estatuto Social ou Contrato Social atualizado, conforme a natureza jurídica da empresa;
    4. Declaração de inexistência de fatos impeditivos;
    5. Declaração de cumprimento do art. 7º, inciso XXXIII, da Constituição Federal (não emprego de menores em condições vedadas);
    6. Certidão Conjunta de Débitos (Tributos Federais, Dívida Ativa da União e Contribuições Sociais);
    7. Certificado de Regularidade do FGTS (CRF);
    8. Certidão Negativa de Débitos Trabalhistas (CNDT);
    9. Certidão de Regularidade Fiscal Estadual;
    10. Certidão de Regularidade Fiscal Municipal;
    11. Certidão Negativa de Falência e Concordata.
  * **RF07.2 (Etapas da Renovação):** Monitorar Atesto do Gestor, Mapa de Vantajosidade / Planilha Orçamentária (*exclusivo GERAD*), DDO (*GPLAD/SUFIN*), Parecer Jurídico e Despacho de Saneamento (*ASJUR/SUJUR*), Assinatura da PAD (*com trava RN06*), Assinatura do Termo Aditivo e Publicidade no DOE-PE (*ASJUR*).

### RF08 — Trilha de Auditoria (Log Imutável de Apostilamentos e Alterações)
* **Descrição:** Registro histórico que não pode ser editado ou apagado pelo usuário dentro da interface do Addon.
* **Características:**
  * **RF08.1:** Gravar automaticamente `usuário SEI`, `data/hora`, `campo alterado`, `valor anterior`, `novo valor` e `número do documento SEI vinculador` sempre que houver alteração em:
    * `GESTOR`
    * `FISCAL`
    * `VALOR` (reajuste / repactuação)
    * `NATUREZA DE DESPESAS`

### RF09 — Exportação, Backup e Disparo Assistido de Notificações
* **Descrição:** Garantir portabilidade dos dados locais e agilidade na comunicação de vencimentos.
* **Características:**
  * **RF09.1 (Exportação Planilha):** Exportar o Inventário Geral (com os exatos 24 campos da GERAD), Fila A e Fila B em formato `.CSV` / `.XLSX`.
  * **RF09.2 (Backup e Sincronização Manual):** Exportar e importar banco completo em `.JSON` para backup de segurança ou compartilhamento entre servidores da GERAD.
  * **RF09.3 (Disparo de Alertas D-90 / D-30 / D-3):** Como extensões locais não possuem servidor SMTP próprio, fornecer botão **"Gerar E-mail de Alerta"** (`mailto:` ou cópia formatada para o cliente de e-mail institucional) já preenchido com os destinatários (`GERAD`, `Setor Responsável`, `Gestor`, `Fiscal` e `Preposto` cadastrados no campo `CONTATOS`) e o texto padrão do marco de alerta.

---

## 3. Regras de Negócio (Motor RN01–RN06)

O Addon deve implementar validações e bloqueios rígidos de interface conforme o Regulamento da AGE/PE e a Lei nº 13.303/2016:

| Código | Regra de Negócio | Comportamento Obrigatório no Addon |
| :--- | :--- | :--- |
| **RN01** | **Teto Máximo de Vigência (Hard Limit)** | Impedir qualquer renovação ordinária cuja soma da vigência inicial + Termos Aditivos ultrapasse **60 meses (5 anos)** a partir da `DATA CELEBRAÇÃO` (art. 71 da Lei nº 13.303/2016). |
| **RN02** | **Ciclo Padrão de Renovação** | Estruturar contratos continuados em **1 vigência inicial (12m) + até 4 renovações sucessivas (12m)** (`12+12+12+12+12 = 60 meses`), mantendo histórico individualizado de cada ciclo (`Ciclo 0` a `Ciclo 4`). |
| **RN03** | **Régua de Alertas Ordinária (Ciclos 1 a 4 — até 48 meses)** | Calcular automaticamente a partir de `TÉRMINO VIGÊNCIA`: <br>• **D-90:** Altera `STATUS` para *Em renovação*, aciona alerta no botão global e habilita disparo de aviso.<br>• **D-30:** Dispara alerta crítico de pendência/análise jurídica.<br>• **D-3:** Dispara alerta máximo de risco de interrupção/extinção contratual. |
| **RN04** | **Trava do Último Ciclo (5º Ano / 49º ao 60º mês)** | Ao atingir o 4º aditivo (60 meses acumulados): **bloquear/desabilitar** o botão *"Novo Aditivo Ordinário"*, alterar o gatilho visual para **Planejamento de Nova Contratação** (exibindo botão de atalho para abrir registro na **Fila A**) e disparar alertas contínuos em **D-90** e **D-60**. |
| **RN05** | **Vedação de Atestado de Capacidade Técnica na Renovação** | **Bloquear/omitir** completamente o campo/checklist de *Atestado de Capacidade Técnica* na **Fila B (Renovação)**, exibindo-o exclusivamente na **Fila A (Novas Contratações)** (orientação ASJUR/SUJUR). |
| **RN06** | **Trava de Alçada e Ordem de Assinatura da PAD** | Impor validação sequencial de etapas:<br>• **Fila B (Renovação):** `1º Assinatura GERAD` → `2º Validação/Aval ASJUR/SUJUR` → `3º Assinatura de 2 Diretores Competentes` (**bloquear** a marcação/liberação para Diretores antes do aval da ASJUR/SUJUR).<br>• **Fila A (Novas Contratações):** `1º Instrução GERAD` → `2º Assinatura conjunta de 2 Diretores` (Diretoria do Setor Responsável + outra Diretoria, de praxe Planejamento e Gestão) → `3º Envio à CPL / ASJUR`. |

> **Nota sobre RN07–RN09:** Caso a GERAD possua regras adicionais (RN07 a RN09) previstas no cabeçalho do documento de origem, o motor de regras do Addon deve ser modularizado em arquivo dedicado (`rulesEngine.js`) para acoplamento imediato sem refatoração de tela.

---

## 4. Modelo de Dados (24 Campos Base + Campos Técnicos)

### 4.1. Dicionário de Dados Principal (Tabela `contratos`)

| # | Campo (GERAD) | Seção | Tipo | Obrig. | Origem / Extração no SEI |
| :---: | :--- | :--- | :--- | :---: | :--- |
| 1 | `N° PROCESSO AGE` | Identificação | Texto / Máscara | Sim | Consultar Processo / Especificação |
| 2 | `SEI` | Identificação | Texto + URL Direta | Sim | Cabeçalho / Link do processo no SEI-PE |
| 3 | `MODALIDADE N°` | Identificação | Enum + Texto | Sim | Contrato / Preâmbulo (Pregão, Dispensa, Inexig.) |
| 4 | `Nº DO CONTRATO` | Identificação | Texto (Único) | Sim | Título do documento / Preâmbulo (ex.: `020/2021`) |
| 5 | `FORNECEDOR` | Fornecedor/Objeto | Texto | Sim | Interessados / Preâmbulo do Contrato |
| 6 | `CNPJMF` | Fornecedor/Objeto | CNPJ (14 dígitos + DV) | Sim | Preâmbulo do Contrato / Certidões (com histórico) |
| 7 | `OBJETO` | Fornecedor/Objeto | Texto longo | Sim | Cláusula Primeira / Do Objeto |
| 8 | `OBJETO ADITADO` | Fornecedor/Objeto | Array de Objetos | Não | Histórico de TAs (`nº TA`, `data`, `resumo`, `link SEI`) |
| 9 | `VALOR` | Financeiro | Moeda (BRL) + Histórico | Sim | Cláusula do Valor / Reajustes e Repactuações |
| 10 | `NATUREZA DE DESPESAS` | Financeiro | Relação 1:N (`tabela aux`) | Sim | DDO / Cláusula Orçamentária (1 ou N códigos) |
| 11 | `DETALHAMENTO / OBSERVAÇÕES` | Geral | Texto longo | Não | Notas operacionais e índice de reajuste |
| 12 | `DATA CELEBRAÇÃO` | Vigência/Prazos | Data | Sim | Data de assinatura do contrato original (marco 60m) |
| 13 | `VIGÊNCIA` | Vigência/Prazos | Inteiro (Meses) | Sim | Cláusula de Vigência (padrão: `12`) |
| 14 | `TIPO DE VIGÊNCIA` | Vigência/Prazos | Enum | Sim | `12m Inicial`, `1º`, `2º`, `3º`, `4º Aditivo` |
| 15 | `INÍCIO DE VIGÊNCIA` | Vigência/Prazos | Data | Sim | Cláusula de Vigência / Termo Aditivo atual |
| 16 | `TÉRMINO VIGÊNCIA` | Vigência/Prazos | Data | Sim | Calculado/Extraído (base da régua de alertas) |
| 17 | `ALERTA` | Vigência/Prazos | Calculado (Badge) | Auto | Derivado de D-90, D-60 (5º ano), D-30, D-3, Vencido |
| 18 | `STATUS` | Vigência/Prazos | Enum | Sim | *Em formalização, Vigente, Em renovação, Aguardando DDO, Análise Jurídica, Em assinatura, Encerrado, Rescindido* |
| 19 | `SETOR RESPONSÁVEL` | Governança | Enum | Sim | *GPLAD/OUVIDORIA, RH, GECOI, ASCOM, SUTIC, SUPEN, SUOPE, SUCRE, ASJUR, PRESI* |
| 20 | `GESTOR` | Governança | Texto / Servidor | Sim | Portaria / Documento de Designação |
| 21 | `FISCAL` | Governança | Texto / Servidor | Sim | Portaria / Documento de Designação |
| 22 | `NÚMERO DOC. SOLICITAÇÃO (GESTOR/FISCAL)` | Governança | Texto + Link SEI | Não | Documento SEI de designação/apostilamento |
| 23 | `DATA DA PUBLICAÇÃO` | Publicidade | Data | Não | Publicação/registro no DOE-PE (ASJUR) |
| 24 | `CONTATOS` | Governança/Forn. | Objeto Estruturado | Sim | E-mails e telefones (Gestor, Fiscal, Preposto) |

### 4.2. Campos Técnicos Complementares (Automação e Auditoria)
* `ciclo_atual`: Inteiro calculado (`0` = Inicial, `1` a `4` = Aditivos).
* `vigencia_acumulada_meses`: Inteiro calculado (soma dos ciclos, travado em `60`).
* `checklist_renovacao`: Array com os **11 documentos obrigatórios** (`id`, `nome`, `status`, `data_validade`, `link_sei_doc`).
* `marcos_etapa`: Objeto com datas, responsáveis e travas de alçada (`SC/TR`, `Vantajosidade GERAD`, `DDO`, `Parecer/Saneamento ASJUR`, `Assinatura PAD`, `Assinatura Instrumento`, `Publicação DOE`).
* `log_auditoria`: Array *append-only* (somente inserção) para alterações de `GESTOR`, `FISCAL`, `VALOR` e `NATUREZA DE DESPESAS`.
* `ultimo_recebimento_sei`: Objeto capturado da tela de andamentos (`data`, `hora`, `dia_semana`, `unidade_remetente`).

---

## 5. Requisitos Não Funcionais (RNF)

* **RNF01 — Arquitetura Manifest V3:** Compatível com Google Chrome e Microsoft Edge modernos, utilizando `service_worker`, `content_scripts`, `sidePanel` e `storage`.
* **RNF02 — Restrição de Domínio e Privacidade:** Permissões (`host_permissions`) estritamente limitadas ao domínio do SEI-PE, sem requisições para servidores externos.
* **RNF03 — Proteção contra Bloqueio (Throttling):** Qualquer leitura em lote sob demanda (apenas em processos já abertos/pretos) deve respeitar intervalo mínimo de **2 a 3 segundos** entre requisições para não acionar alertas no WAF da ATI.
* **RNF04 — Compatibilidade de Interface SEI:** Seletores DOM resilientes para suportar estruturas de *iframes* (`ifrArvore`, `ifrVisualizacao`) e diferenças visuais entre versões do SEI 3 e SEI 4.
* **RNF05 — Usabilidade:** Abertura do painel em 1 clique sem fechar ao navegar nas páginas do SEI (*Side Panel API*), com feedback visual claro de erros de validação (ex.: bloqueio da RN01, RN04 e RN06 com explicação normativa em tooltip).