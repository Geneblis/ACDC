# Como o AC/DC funciona

## Visão geral

O AC/DC é uma extensão Manifest V3. Ela aproveita a sessão que o usuário já abriu no SEI, lê o que está na tela e organiza os prazos em um painel lateral. É um indicador: não assina, não tramita e não altera nada no SEI.

| Parte | Arquivo | Papel |
| --- | --- | --- |
| Página do SEI | `src/content/sei_content.js` | Lê a tela, marca a lista de processos e clica nos atalhos que o usuário pediu |
| Segundo plano | `src/background/service_worker.js` | Valida o que vem da página, conta pendências e coordena a navegação |
| Painel | `src/sidepanel/` | Todas as telas |
| Regras e dados | `src/lib/` | Regras de negócio, extração, exportação e banco de dados |
| Leitor de PDF | `vendor/pdfjs/` | PDF.js 6.5.438, sem alterações |

## Telas

| Aba | Conteúdo |
| --- | --- |
| Alertas | Pendências por gravidade, processos não abertos no SEI, atalhos e e-mail pronto |
| Inventário | Cadastro (22 campos), filtros, revisão linha por linha e histórico de Termos Aditivos/valores dos contratos |
| Dados | Planilhas, backup, transparência LGPD, desvinculação do SEI e exclusão total |
| Ajustes | Leitura segura, setores (manual, unidade do SEI e JSON local) e limites de vigência |

## Reconhecimento do SEI

A extensão roda em endereços `https` que contêm `/sei/` e confirma, pelos elementos da página, que se trata do SEI. O primeiro endereço encontrado passa a ser o confiável. Se aparecer outro, ela o ignora e pergunta ao usuário no painel.

Na tela de login do SEI, a extensão só mostra o botão que abre o painel. Ela não lê nada dessa tela e não vincula nem registra o endereço do SEI antes do login.

SEI servido sem `https` não é suportado.

## Setores

Cada setor tem sigla, nome, termos, e-mail e a opção de receber todos os alertas. A sigla, o nome e os termos são usados para:

- mostrar o setor nos processos novos;
- sugerir o setor responsável ao extrair dados;
- encontrar contratos na busca, inclusive por um termo do setor.

A comparação ignora acentos e maiúsculas e só aceita palavras inteiras. Nenhum setor vem pré-carregado no código: o usuário cadastra manualmente, usa a unidade lida do próprio SEI ou importa/exporta um arquivo `setores.json` local.

## Processos novos

A lista é lida quando o usuário visita o "Controle de Processos".

- **Ninguém da unidade abriu:** o SEI mostra o processo em vermelho.
- **Você ainda não abriu:** o processo não foi aberto neste navegador desde a instalação.

No primeiro dia de uso, os processos que a unidade já tinha aberto são tomados como ponto de partida; sem isso, todos pareceriam novos. A contagem considera apenas processos cujo tipo ou especificação fala de contrato. Os demais aparecem ao marcar a opção na tela.

A extensão nunca abre um processo sozinha. Abrir um processo não recebido registra o recebimento no SEI, por isso o painel pede confirmação.

## Atalhos

Os links do SEI valem só para a sessão atual. Por isso, os botões usam a pesquisa rápida do próprio SEI com o número do processo ou do documento e, em seguida, clicam no atalho da tela. Se o SEI estiver fechado, a extensão o abre e continua depois do login. Há um intervalo mínimo de 2,5 segundos entre navegações, e não existe leitura em lote.

## Extração

| Tela aberta | O que é procurado |
| --- | --- |
| Contrato ou aditivo (texto ou PDF) | Nº, modalidade, fornecedor, CNPJ, objeto, valor, datas e vigência |
| Dados do processo | Especificação, interessados e CNPJ |
| Andamentos | Data, hora, dia da semana e unidade de origem do último recebimento |
| Certidão | Data de validade |

Cada valor aparece com o trecho de onde saiu. Nada é salvo sem o usuário clicar em **Salvar**.

## Regras de negócio

| Regra | Comportamento |
| --- | --- |
| RN01 | Bloqueia a renovação que ultrapasse o limite total, contado da celebração (padrão: 60 meses) |
| RN02 | Um ciclo inicial e um número máximo de renovações (padrão: 12 meses e 4 renovações), com histórico de cada ciclo |
| RN03 | Alertas a 90, 60, 30 e 3 dias do término efetivo (considerando a última extensão/aditivo); aos 90 dias, o status muda para "Em renovação" |
| RN04 | No último ciclo, bloqueia o aditivo ordinário, sugere nova contratação e alerta a 90, 60, 30 e 3 dias |
| RN05 | O Atestado de Capacidade Técnica existe só na Fila A |
| RN06 | As assinaturas da autorização de despesa seguem ordem obrigatória, diferente em cada fila |

Os limites das regras RN01 e RN02 podem ser mudados em **Ajustes**. As demais regras ficam em `src/lib/config.js` e `src/lib/rulesEngine.js`.

Um contrato que já passou do limite pode ser cadastrado, com aviso. Uma edição não pode estender um contrato além do limite.

Cores: verde, mais de 90 dias; amarelo, de 30 a 90; vermelho, menos de 30 ou vencido; roxo, último ciclo.

## Dados guardados

| Onde | O quê | Até quando |
| --- | --- | --- |
| IndexedDB (`acdc`) | Contratos (sem trechos brutos de documentos), setores, limites, endereço do SEI e códigos de processos vistos (podados após 180 dias sem listagem) | Até o usuário apagar |
| Memória da sessão (`chrome.storage.session`) | Lista resumida de processos lida, usuário e unidade atuais, abas SEI verificadas e navegação em curso | Até fechar o navegador |

O botão **Excluir** no contrato permite eliminação individual (com confirmação dupla quando há trilha de auditoria, atendendo ao art. 18 da LGPD). O botão **Apagar todos os dados** remove tudo de uma vez, inclusive trilha de auditoria e setores.

A trilha de auditoria registra mudanças de gestor, fiscal e valor. Ela não pode ser editada pelo painel nem reescrita por importação de backup. Por ficar no computador do usuário, ela não tem valor de prova: o registro oficial é o do SEI.

## Privacidade e LGPD

| Princípio (Lei nº 13.709/2018) | Como é atendido |
| --- | --- |
| Finalidade e necessidade (art. 6º, I e III) | Só guarda o que serve para controlar contratos. Documentos são lidos na memória, CPFs válidos são mascarados na revisão e trechos brutos não são salvos |
| Transparência (art. 6º, VI) | A aba Dados explica o que é guardado |
| Segurança (art. 6º, VII) | Dados isolados das páginas, sem envio externo |
| Acesso, correção e portabilidade (art. 18) | Edição no painel, planilhas e backup |
| Eliminação (art. 18) | Botão para apagar tudo |

O uso dos dados pessoais continua sob responsabilidade da instituição. Os cuidados abaixo dependem dela e do usuário:

- os dados não são criptografados no disco; proteja a conta do computador;
- planilhas, backups e e-mails saem da extensão quando o usuário os gera;
- em computador compartilhado, use um perfil de navegador para cada pessoa.

## Segurança

| Risco | Proteção |
| --- | --- |
| Página falsa se passar por SEI | Só o endereço reconhecido é aceito; outro exige confirmação |
| Texto malicioso em um processo | Exibido sempre como texto, nunca como código; tamanho limitado |
| Vazamento de dados | Nenhuma chamada externa; a política de segurança bloqueia conexões das telas da extensão |
| Backup adulterado | Campos verificados um a um; o log existente não pode ser reescrito |
| Fórmula escondida em planilha | Neutralizada no CSV; gravada como texto no Excel |
| Link perigoso em um documento | Só abre endereço do SEI reconhecido |

Permissões usadas: `storage` e `unlimitedStorage` (guardar os dados), `sidePanel` (painel) e `alarms` (recalcular os prazos a cada hora).

## Limitações

- A leitura depende dos elementos das telas do SEI 3 e 4. Personalizações ou versões novas podem exigir ajuste em `src/content/sei_content.js`.
- PDF digitalizado como imagem não tem texto para ler.
- O e-mail é preparado, mas quem envia é o usuário.
- Na árvore do processo, documentos em pastas fechadas só são vistos depois que a pasta é aberta.

## Desenvolvimento

Não há etapa de compilação nem dependências para instalar. Para rodar os testes, com Node 24 ou mais novo:

```
npm test
```

Os testes usam versões simuladas do navegador (`tests/chrome-falso.js` e `tests/dom-falso.js`).

Para gerar uma versão, atualize o número em `manifest.json`, registre as mudanças em [PATCH_NOTES.md](PATCH_NOTES.md) e compacte `manifest.json`, `src`, `vendor`, `README.md`, `LICENSE` e `.docs` em `release/acdc-vX.Y.Z.zip`.
