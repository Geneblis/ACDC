# AC/DC — Agente de Controle de Contratos

> **Cooper!** Gerir o SEI sem sofrer.

Extensão de código aberto para Chrome, Edge e outros navegadores baseados em Chromium. Ela mostra, ao lado do SEI (Sistema Eletrônico de Informações), quais contratos estão vencidos ou perto de vencer, quais processos você ainda não abriu e para onde ir em cada caso.

Serve a qualquer instituição que use o SEI. Não precisa de servidor, de API nem de senha.

## O que ela faz

- **Alertas:** lista contratos vencidos ou a vencer, novos documentos e processos ainda não abertos no SEI.
- **Atalhos para o SEI:** botões levam ao processo, aos andamentos, aos dados do processo e ao último contrato ou aditivo.
- **Leitura da tela:** encontra nº do contrato, CNPJ, valor, vigência e outros campos na tela ou no PDF aberto, com revisão linha por linha antes de salvar.
- **Inventário:** cadastro de contratos (22 campos) com busca, filtros, histórico de Termos Aditivos (datas antigas, novas, vigentes e valores), histórico de valor e CNPJ e trilha de auditoria.
- **Planilhas e backup:** exporta para Excel e CSV, e salva ou importa um backup local e setores em JSON.

## Como instalar

1. Baixe o arquivo `.zip` mais recente da pasta [release](release) e extraia em uma pasta que você não vá apagar.
2. Abra `chrome://extensions` (ou `edge://extensions`).
3. Ative o **Modo do desenvolvedor**.
4. Clique em **Carregar sem compactação** e escolha a pasta extraída.

O navegador avisa que a extensão pode ler dados em sites. Isso ocorre porque cada instituição tem um endereço de SEI diferente. Na prática, ela só roda nas páginas do SEI (endereços com `/sei/` e a tela de login) e só funciona no primeiro SEI que reconhecer.

Requer Chrome ou Edge 120 ou mais novo.

## Primeiros passos

1. Entre no SEI como sempre faz. A extensão reconhece o endereço sozinha.
2. Clique no botão do AC/DC no canto superior direito da página, ou no ícone da extensão, para abrir o painel. O botão aparece até na tela de login.
3. O painel avisa que faltam os setores. Clique em **Configurar setores** e cadastre aqueles com que você trabalha.
4. Abra um processo de contrato e clique em **Extrair desta tela**. Confira os valores e salve.

Dá para usar sem configurar os setores. Eles servem para a extensão reconhecer de qual setor é cada processo.

## Seus dados

- Tudo fica no banco de dados do seu navegador. Nada é enviado para fora.
- A extensão não lê senhas e não abre processos sozinha.
- Em **Dados**, você pode apagar tudo quando quiser.

Os detalhes de privacidade, segurança e LGPD estão na [documentação](.docs/DOCUMENTACAO.md).

## Documentação

- [Como o projeto funciona](.docs/DOCUMENTACAO.md)
- [Histórico de versões](.docs/PATCH_NOTES.md)

## Licença

[MIT](LICENSE). O leitor de PDF incluído é o [PDF.js](vendor/pdfjs/LICENSE), da Mozilla, sob licença Apache 2.0.

> Projeto independente, sem vínculo com os mantenedores do SEI.
