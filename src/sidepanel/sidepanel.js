// Side panel UI for AC/DC (Cooper!). Plain ES modules, no build step.

import { carregar, atualizar, salvar, dbVazio, onMudanca } from '../lib/storage.js';
import {
  STATUS, SETORES, TIPOS_VIGENCIA, MODALIDADES, DOC_STATUS,
  ETAPAS_FILA_A, ETAPAS_FILA_B, PAD_SEQUENCIA, CAMPOS_INVENTARIO,
} from '../lib/constants.js';
import { calcAlerta, listarPendencias, avaliarRenovacao, podeMarcarPasso } from '../lib/rulesEngine.js';
import {
  novoContrato, validarContrato, salvarContrato, aplicarAditivo,
  novaFilaA, novaFilaB, promoverFilaA, progresso,
} from '../lib/contratos.js';
import {
  inventarioCSV, filaACSV, filaBCSV, baixar, montarEmail, mailtoUrl,
} from '../lib/exportar.js';
import { formatBR, todayISO } from '../lib/dates.js';

const conteudo = document.getElementById('conteudo');
let abaAtual = 'alertas';
let sessaoSei = null;
let filtroBusca = '';
let filtroStatus = '';
let editandoContratoId = null; // null = list, 'novo' = new, id = edit
let expandidoA = null;
let expandidoB = null;
let feedback = null; // { tipo: 'ok'|'erro'|'aviso', texto }
let extracaoPendente = null;
let camposImportados = {};

const h = (tag, props = {}, ...filhos) => {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...filhos.flat().filter((x) => x != null && x !== false));
  return el;
};

const setMsg = (tipo, texto) => { feedback = { tipo, texto }; };

function renderMsg() {
  if (!feedback) return null;
  const el = h('div', { className: `msg ${feedback.tipo}` }, feedback.texto);
  feedback = null;
  return el;
}

function selectEl(opcoes, valor, props = {}) {
  const sel = h('select', props,
    h('option', { value: '' }, '—'),
    ...opcoes.map((o) => h('option', { value: o, selected: o === valor }, o)));
  return sel;
}

function trocarAba(aba) {
  abaAtual = aba;
  document.querySelectorAll('#abas button').forEach((b) => b.classList.toggle('ativa', b.dataset.aba === aba));
  render();
}

function blocoPad(fila, reg, onSalvar) {
  const seq = PAD_SEQUENCIA[fila];
  const pad = reg.pad || {};
  const wrap = h('div', {}, h('h4', { className: 'sub' }, 'Assinatura da PAD (RN06)'));
  const dirInput = h('input', {
    type: 'text',
    placeholder: 'Nomes dos 2 diretores (separados por vírgula)',
    value: (pad.diretores?.nomes || []).join(', '),
  });
  for (const passo of seq) {
    const feito = !!pad[passo.id]?.concluido;
    const chk = h('input', {
      type: 'checkbox',
      checked: feito,
      onchange: async () => {
        if (chk.checked) {
          const diretores = dirInput.value.split(',').map((s) => s.trim()).filter(Boolean);
          const check = podeMarcarPasso(fila, pad, passo.id, { diretores });
          if (!check.ok) {
            chk.checked = false;
            setMsg('erro', `${check.motivo}${check.norma ? ` (${check.norma})` : ''}`);
            return render();
          }
        }
        await onSalvar((r) => {
          r.pad = r.pad || {};
          r.pad[passo.id] = {
            ...(r.pad[passo.id] || {}),
            concluido: chk.checked,
            em: chk.checked ? todayISO() : '',
            ...(passo.exigeDiretores ? { nomes: dirInput.value.split(',').map((s) => s.trim()).filter(Boolean) } : {}),
          };
        });
      },
    });
    const row = h('div', { className: 'check-row' }, chk, h('label', {}, passo.nome));
    wrap.append(row);
    if (passo.exigeDiretores) {
      wrap.append(h('div', { className: 'campo', style: 'margin:4px 0 6px 24px;' }, dirInput));
    }
  }
  return wrap;
}

const telas = {
  // RF02.2 — triage list ordered by severity.
  async alertas(db) {
    const itens = listarPendencias(db);
    if (!itens.length) return [renderMsg(), h('p', { className: 'vazio' }, 'Nenhuma pendência no momento.')];
    return [
      renderMsg(),
      h('p', { className: 'meta' }, `${itens.length} pendência(s) ordenada(s) por gravidade.`),
      ...itens.map((i) => {
        const c = db.contratos.find((x) => x.id === i.contrato_id) || {};
        const email = montarEmail(i, c);
        return h('div', { className: `card g${i.gravidade}` },
          h('div', { className: 'card-topo' },
            h('strong', {}, `${i.tipo} · ${i.numero_contrato || '—'}`),
            h('span', { className: 'meta' }, i.dias < 0 ? `${-i.dias}d em atraso` : `${i.dias}d restante(s)`)),
          h('div', {}, i.fornecedor || ''),
          i.doc_id ? h('div', { className: 'meta' }, `Documento vencido: ${i.doc_id}`) : null,
          h('div', { className: 'card-acoes' },
            c.id ? h('button', {
              className: 'btn mini',
              onclick: () => { editandoContratoId = c.id; trocarAba('inventario'); },
            }, 'Abrir contrato') : null,
            h('a', { className: 'btn mini', href: mailtoUrl(email), style: 'text-decoration:none;' }, 'Gerar e-mail'),
            h('button', {
              className: 'btn mini',
              onclick: async () => {
                await navigator.clipboard.writeText(`${email.assunto}\n\n${email.corpo}`);
                setMsg('ok', 'Texto do alerta copiado.');
                render();
              },
            }, 'Copiar texto')));
      }),
    ];
  },

  // RF05 — inventory list, filters and 24-field form.
  async inventario(db) {
    if (editandoContratoId) return renderFormContrato(db);

    const q = filtroBusca.trim().toLowerCase();
    const lista = db.contratos.filter((c) => {
      if (filtroStatus && c.status !== filtroStatus) return false;
      if (!q) return true;
      return [c.numero_contrato, c.sei, c.fornecedor, c.cnpj, c.objeto, c.gestor, c.setor_responsavel]
        .some((v) => String(v || '').toLowerCase().includes(q));
    });

    const buscaInput = h('input', {
      type: 'search',
      placeholder: 'Buscar contrato, SEI, fornecedor...',
      value: filtroBusca,
      oninput: (e) => { filtroBusca = e.target.value; },
      onkeydown: (e) => { if (e.key === 'Enter') render(); },
    });
    const statusSel = h('select', {
      onchange: (e) => { filtroStatus = e.target.value; render(); },
    },
    h('option', { value: '' }, 'Todos os status'),
    ...STATUS.map((s) => h('option', { value: s, selected: s === filtroStatus }, s)));

    return [
      renderMsg(),
      h('div', { className: 'barra' },
        buscaInput,
        statusSel,
        h('button', { className: 'btn mini', onclick: () => render() }, 'Filtrar'),
        h('button', {
          className: 'btn prim mini',
          onclick: () => { editandoContratoId = 'novo'; render(); },
        }, '+ Novo')),
      !lista.length
        ? h('p', { className: 'vazio' }, db.contratos.length ? 'Nenhum contrato encontrado.' : 'Nenhum contrato cadastrado.')
        : lista.map((c) => {
          const al = calcAlerta(c);
          const av = avaliarRenovacao(c);
          return h('div', { className: `card sem-${al.semaforo}` },
            h('div', { className: 'card-topo' },
              h('strong', {}, c.numero_contrato || c.sei || 'Sem número'),
              al.codigo ? h('span', { className: `badge ${al.semaforo}` }, al.codigo) : null),
            h('div', {}, c.fornecedor || 'Fornecedor não informado'),
            h('div', { className: 'meta' }, [
              c.status,
              c.termino_vigencia ? `Término: ${formatBR(c.termino_vigencia)}` : '',
              c.setor_responsavel,
            ].filter(Boolean).join(' · ')),
            h('div', { className: 'card-acoes' },
              h('button', {
                className: 'btn mini',
                onclick: () => { editandoContratoId = c.id; render(); },
              }, 'Editar'),
              av.ok ? h('button', {
                className: 'btn mini',
                onclick: async () => {
                  const existente = db.filaB.find((r) => r.contrato_id === c.id && r.status === 'Em andamento');
                  if (existente) {
                    expandidoB = existente.id;
                  } else {
                    const reg = novaFilaB(c.id);
                    await atualizar((d) => { d.filaB.push(reg); });
                    expandidoB = reg.id;
                    setMsg('ok', 'Renovação criada na Fila B.');
                  }
                  trocarAba('filaB');
                },
              }, 'Renovar (Fila B)') : h('span', { className: 'meta' }, av.regra ? `${av.regra}: nova contratação` : '')));
        }),
    ];
  },

  // RF06 — Fila A (new contracts).
  async filaA(db) {
    const novoForm = h('form', {
      className: 'card',
      onsubmit: async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        const reg = novaFilaA({
          sei: fd.get('sei').trim(),
          fornecedor: fd.get('fornecedor').trim(),
          objeto: fd.get('objeto').trim(),
        });
        if (!reg.sei && !reg.fornecedor) {
          setMsg('erro', 'Informe ao menos o SEI ou fornecedor.');
          return render();
        }
        await atualizar((d) => { d.filaA.push(reg); });
        expandidoA = reg.id;
        setMsg('ok', 'Processo adicionado à Fila A.');
        render();
      },
    },
    h('div', { className: 'barra', style: 'margin-bottom:4px;' },
      h('input', { name: 'sei', placeholder: 'Nº SEI', style: 'flex:1;min-width:90px;' }),
      h('input', { name: 'fornecedor', placeholder: 'Fornecedor', style: 'flex:1;min-width:90px;' })),
    h('div', { className: 'barra', style: 'margin-bottom:0;' },
      h('input', { name: 'objeto', placeholder: 'Objeto resumido', style: 'flex:1;' }),
      h('button', { className: 'btn prim mini', type: 'submit' }, '+ Nova contratação')));

    return [
      renderMsg(),
      novoForm,
      !db.filaA.length
        ? h('p', { className: 'vazio' }, 'Nenhum processo na Fila A.')
        : db.filaA.map((r) => {
          const [feitos, total] = progresso(ETAPAS_FILA_A, r.etapas);
          const aberto = expandidoA === r.id;
          const card = h('div', { className: 'card' },
            h('div', { className: 'card-topo' },
              h('strong', {}, r.sei || r.numero_contrato || 'Novo processo'),
              h('span', { className: 'meta' }, `${feitos}/${total} etapas`)),
            h('div', {}, r.fornecedor || r.objeto || ''),
            r.promovido_contrato_id ? h('div', { className: 'meta' }, 'Promovido ao Inventário.') : null,
            h('div', { className: 'card-acoes' },
              h('button', { className: 'btn mini', onclick: () => { expandidoA = aberto ? null : r.id; render(); } }, aberto ? 'Fechar' : 'Detalhes'),
              h('button', {
                className: 'btn mini perigo',
                onclick: async () => {
                  if (!confirm('Remover este registro da Fila A?')) return;
                  await atualizar((d) => { d.filaA = d.filaA.filter((x) => x.id !== r.id); });
                  render();
                },
              }, 'Excluir')));
          if (aberto) {
            const mutar = (fn) => atualizar((d) => {
              const target = d.filaA.find((x) => x.id === r.id);
              if (target) fn(target);
            }).then(render);

            const metaForm = h('form', {
              className: 'form-grid',
              onsubmit: (e) => {
                e.preventDefault();
                const fd = new FormData(e.target);
                mutar((x) => {
                  x.numero_contrato = fd.get('numero_contrato').trim();
                  x.data_celebracao = fd.get('data_celebracao');
                  x.data_publicacao = fd.get('data_publicacao');
                  x.cnpj = fd.get('cnpj').trim();
                  x.setor_responsavel = fd.get('setor_responsavel');
                });
                setMsg('ok', 'Dados atualizados.');
              },
            },
            h('div', { className: 'campo' }, h('label', {}, 'Nº do Contrato'), h('input', { name: 'numero_contrato', value: r.numero_contrato || '' })),
            h('div', { className: 'campo' }, h('label', {}, 'CNPJ'), h('input', { name: 'cnpj', value: r.cnpj || '' })),
            h('div', { className: 'campo' }, h('label', {}, 'Data Celebração'), h('input', { name: 'data_celebracao', type: 'date', value: r.data_celebracao || '' })),
            h('div', { className: 'campo' }, h('label', {}, 'Data Publicação'), h('input', { name: 'data_publicacao', type: 'date', value: r.data_publicacao || '' })),
            h('div', { className: 'campo' }, h('label', {}, 'Setor Responsável'), selectEl(SETORES, r.setor_responsavel, { name: 'setor_responsavel' })),
            h('button', { className: 'btn mini', type: 'submit' }, 'Salvar dados'));

            const etapasWrap = h('div', {}, h('h4', { className: 'sub' }, 'Etapas'));
            for (const et of ETAPAS_FILA_A) {
              const chk = h('input', {
                type: 'checkbox',
                checked: !!r.etapas?.[et.id]?.concluida,
                onchange: () => mutar((x) => {
                  x.etapas = x.etapas || {};
                  x.etapas[et.id] = { concluida: chk.checked, conclusao: chk.checked ? todayISO() : '' };
                }),
              });
              etapasWrap.append(h('div', { className: 'check-row' }, chk,
                h('label', {}, et.nome, et.responsavel ? h('span', { className: 'meta' }, ` · ${et.responsavel}`) : null)));
            }

            const atestadoChk = h('input', {
              type: 'checkbox',
              checked: r.atestado?.status === 'Válido',
              onchange: () => mutar((x) => {
                x.atestado = { ...(x.atestado || {}), status: atestadoChk.checked ? 'Válido' : 'Pendente' };
              }),
            });

            const promoBtn = h('button', {
              className: 'btn prim mini',
              style: 'margin-top:8px;',
              onclick: async () => {
                const res = promoverFilaA(r);
                if (!res.ok) {
                  setMsg('erro', res.motivo);
                  return render();
                }
                await atualizar((d) => {
                  d.contratos.push(res.contrato);
                  const target = d.filaA.find((x) => x.id === r.id);
                  if (target) { target.status = 'Concluída'; target.promovido_contrato_id = res.contrato.id; }
                });
                setMsg('ok', 'Contrato promovido ao Inventário (Ciclo 0).');
                render();
              },
            }, 'Promover para Inventário');

            card.append(
              h('div', { style: 'margin-top:8px;' },
                metaForm,
                etapasWrap,
                h('h4', { className: 'sub' }, 'Exclusivo Fila A (RN05)'),
                h('div', { className: 'check-row' }, atestadoChk, h('label', {}, 'Atestado de Capacidade Técnica válido')),
                blocoPad('A', r, mutar),
                !r.promovido_contrato_id ? promoBtn : null));
          }
          return card;
        }),
    ];
  },

  // RF07 — Fila B (renewals, 11-document checklist, TA application).
  async filaB(db) {
    return [
      renderMsg(),
      !db.filaB.length
        ? h('p', { className: 'vazio' }, 'Nenhuma renovação em andamento. Inicie pela aba Inventário.')
        : db.filaB.map((r) => {
          const c = db.contratos.find((x) => x.id === r.contrato_id) || {};
          const [feitos, total] = progresso(ETAPAS_FILA_B, r.etapas);
          const validos = (r.checklist || []).filter((d) => d.status === 'Válido').length;
          const aberto = expandidoB === r.id;
          const card = h('div', { className: 'card' },
            h('div', { className: 'card-topo' },
              h('strong', {}, c.numero_contrato || 'Contrato removido'),
              h('span', { className: 'meta' }, `${validos}/${(r.checklist || []).length} docs · ${feitos}/${total} etapas`)),
            h('div', {}, c.fornecedor || ''),
            h('div', { className: 'card-acoes' },
              h('button', { className: 'btn mini', onclick: () => { expandidoB = aberto ? null : r.id; render(); } }, aberto ? 'Fechar' : 'Detalhes'),
              h('button', {
                className: 'btn mini perigo',
                onclick: async () => {
                  if (!confirm('Remover esta renovação da Fila B?')) return;
                  await atualizar((d) => { d.filaB = d.filaB.filter((x) => x.id !== r.id); });
                  render();
                },
              }, 'Excluir')));
          if (aberto) {
            const mutar = (fn) => atualizar((d) => {
              const target = d.filaB.find((x) => x.id === r.id);
              if (target) fn(target);
            }).then(render);

            const docsWrap = h('div', {}, h('h4', { className: 'sub' }, 'Checklist (11 documentos — sem Atestado, RN05)'));
            for (const doc of r.checklist || []) {
              const sel = h('select', {
                onchange: () => mutar((x) => {
                  const target = x.checklist.find((d) => d.id === doc.id);
                  if (target) target.status = sel.value;
                }),
              }, ...DOC_STATUS.map((s) => h('option', { value: s, selected: s === doc.status }, s)));
              const val = h('input', {
                type: 'date',
                value: doc.data_validade || '',
                title: 'Data de validade',
                onchange: () => mutar((x) => {
                  const target = x.checklist.find((d) => d.id === doc.id);
                  if (target) target.data_validade = val.value;
                }),
              });
              const link = h('input', {
                type: 'url',
                placeholder: 'Link SEI',
                value: doc.link || '',
                onchange: () => mutar((x) => {
                  const target = x.checklist.find((d) => d.id === doc.id);
                  if (target) target.link = link.value.trim();
                }),
              });
              docsWrap.append(h('div', { className: 'doc-row' },
                h('div', {}, doc.nome),
                h('div', { className: 'doc-controles' }, sel, val, link)));
            }

            const etapasWrap = h('div', {}, h('h4', { className: 'sub' }, 'Etapas'));
            for (const et of ETAPAS_FILA_B) {
              const chk = h('input', {
                type: 'checkbox',
                checked: !!r.etapas?.[et.id]?.concluida,
                onchange: () => mutar((x) => {
                  x.etapas = x.etapas || {};
                  x.etapas[et.id] = { concluida: chk.checked, conclusao: chk.checked ? todayISO() : '' };
                }),
              });
              etapasWrap.append(h('div', { className: 'check-row' }, chk,
                h('label', {}, et.nome, et.responsavel ? h('span', { className: 'meta' }, ` · ${et.responsavel}`) : null)));
            }

            const taForm = h('form', {
              className: 'form-grid',
              style: 'margin-top:8px;',
              onsubmit: async (e) => {
                e.preventDefault();
                if (!c.id) { setMsg('erro', 'Contrato não encontrado.'); return render(); }
                const fd = new FormData(e.target);
                const res = aplicarAditivo(c, {
                  numero: fd.get('ta_numero').trim(),
                  data: fd.get('ta_data'),
                  meses: Number(fd.get('ta_meses')) || 12,
                  valor: fd.get('ta_valor'),
                  resumo: fd.get('ta_resumo').trim(),
                });
                if (!res.ok) {
                  setMsg('erro', `${res.motivo}${res.norma ? ` (${res.norma})` : ''}`);
                  return render();
                }
                await atualizar((d) => {
                  const idx = d.contratos.findIndex((x) => x.id === c.id);
                  if (idx >= 0) d.contratos[idx] = res.contrato;
                  const rb = d.filaB.find((x) => x.id === r.id);
                  if (rb) rb.status = 'Concluída';
                });
                setMsg('ok', `Termo Aditivo aplicado (${res.contrato.tipo_vigencia}).`);
                render();
              },
            },
            h('h4', { className: 'sub' }, 'Aplicar Termo Aditivo (RN01/RN02/RN04)'),
            h('div', { className: 'campo' }, h('label', {}, 'Nº TA'), h('input', { name: 'ta_numero', placeholder: 'ex.: 01/2026' })),
            h('div', { className: 'campo' }, h('label', {}, 'Data'), h('input', { name: 'ta_data', type: 'date' })),
            h('div', { className: 'campo' }, h('label', {}, 'Meses'), h('input', { name: 'ta_meses', type: 'number', value: 12, min: 1 })),
            h('div', { className: 'campo' }, h('label', {}, 'Novo valor (opcional)'), h('input', { name: 'ta_valor', type: 'number', step: '0.01' })),
            h('div', { className: 'campo' }, h('label', {}, 'Resumo'), h('input', { name: 'ta_resumo' })),
            h('button', { className: 'btn prim mini', type: 'submit' }, 'Concluir renovação'));

            card.append(docsWrap, etapasWrap, blocoPad('B', r, mutar), r.status !== 'Concluída' ? taForm : h('p', { className: 'meta' }, 'Renovação concluída.'));
          }
          return card;
        }),
    ];
  },

  // RF09 — CSV export and JSON backup/restore.
  async dados(db) {
    const fileInput = h('input', {
      type: 'file',
      accept: '.json,application/json',
      style: 'display:none;',
      onchange: async () => {
        const file = fileInput.files[0];
        if (!file) return;
        try {
          const parsed = JSON.parse(await file.text());
          if (!Array.isArray(parsed.contratos)) throw new Error('Arquivo JSON inválido (sem lista de contratos).');
          if (!confirm(`Substituir dados atuais por ${parsed.contratos.length} contrato(s) do backup?`)) return;
          await salvar({ ...dbVazio(), ...parsed });
          setMsg('ok', 'Backup importado.');
        } catch (err) {
          setMsg('erro', `Falha ao importar: ${err.message}`);
        }
        render();
      },
    });

    return [
      renderMsg(),
      h('div', { className: 'bloco' },
        h('h3', { className: 'secao' }, 'Resumo local'),
        h('p', { className: 'meta' }, `${db.contratos.length} contrato(s) · ${db.filaA.length} na Fila A · ${db.filaB.length} na Fila B.`),
        h('p', { className: 'meta' }, 'Tudo é salvo localmente no navegador (nenhum dado sai sem sua ação).')),
      h('div', { className: 'bloco' },
        h('h3', { className: 'secao' }, 'Exportar planilhas (CSV)'),
        h('div', { className: 'card-acoes' },
          h('button', { className: 'btn', onclick: () => baixar(`acdc-inventario-${todayISO()}.csv`, inventarioCSV(db.contratos, calcAlerta)) }, 'Inventário (24 campos)'),
          h('button', { className: 'btn', onclick: () => baixar(`acdc-fila-a-${todayISO()}.csv`, filaACSV(db.filaA)) }, 'Fila A'),
          h('button', { className: 'btn', onclick: () => baixar(`acdc-fila-b-${todayISO()}.csv`, filaBCSV(db.filaB, db.contratos)) }, 'Fila B'))),
      h('div', { className: 'bloco' },
        h('h3', { className: 'secao' }, 'Backup (JSON)'),
        h('div', { className: 'card-acoes' },
          h('button', {
            className: 'btn prim',
            onclick: () => baixar(`acdc-backup-${todayISO()}.json`, JSON.stringify(db, null, 2), 'application/json'),
          }, 'Baixar backup'),
          h('button', { className: 'btn', onclick: () => fileInput.click() }, 'Importar backup'),
          fileInput)),
    ];
  },
};

function renderFormContrato(db) {
  const existente = editandoContratoId === 'novo' ? null : db.contratos.find((x) => x.id === editandoContratoId);
  const c = { ...(existente || novoContrato()), ...camposImportados };
  const docAuditoriaInput = h('input', { type: 'text', name: '_doc_sei', placeholder: 'Nº doc SEI (para trilha de auditoria, se alterar)' });

  const extracaoCard = extracaoPendente
    ? h('div', { className: 'card' },
      h('strong', {}, 'Extração assistida do SEI'),
      h('p', { className: 'meta' }, 'Revise os valores e os trechos de origem antes de aplicar ao formulário. Nada será salvo sem sua confirmação.'),
      ...Object.entries(extracaoPendente.campos).map(([chave, resultado]) =>
        h('details', { style: 'margin:6px 0;' },
          h('summary', {}, `${CAMPOS_INVENTARIO.find((f) => f.key === chave)?.label || chave}: ${resultado.valor}`),
          h('p', { className: 'meta' }, resultado.trecho))),
      h('div', { className: 'card-acoes' },
        h('button', {
          className: 'btn prim mini',
          onclick: () => { camposImportados = Object.fromEntries(Object.entries(extracaoPendente.campos).map(([k, v]) => [k, v.valor])); render(); },
        }, 'Usar valores no formulário'),
        h('button', {
          className: 'btn mini',
          onclick: async () => {
            extracaoPendente = null;
            camposImportados = {};
            await chrome.storage.session.remove('extracaoSei');
            render();
          },
        }, 'Descartar')))
    : null;
  const extracaoAviso = Object.keys(camposImportados).length
    ? h('div', { className: 'msg aviso' }, 'Valores extraídos preenchidos. Confira e ajuste os campos antes de salvar.')
    : null;

  const form = h('form', {
    className: 'form-grid',
    onsubmit: async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const dados = { id: c.id };
      for (const f of CAMPOS_INVENTARIO) {
        if (f.key === 'alerta') continue;
        dados[f.key] = fd.get(f.key) ?? '';
      }
      if (dados.valor !== '') dados.valor = Number(dados.valor);
      if (dados.vigencia_meses !== '') dados.vigencia_meses = Number(dados.vigencia_meses);
      const { erros, avisos } = validarContrato(dados);
      if (erros.length) {
        setMsg('erro', erros.join(' '));
        return render();
      }
      await atualizar((d) => salvarContrato(d, dados, {
        usuario: sessaoSei?.usuario || 'desconhecido',
        doc: fd.get('_doc_sei') || '',
      }));
      setMsg(avisos.length ? 'aviso' : 'ok', avisos.length ? `Salvo com aviso: ${avisos.join(' ')}` : 'Contrato salvo.');
      extracaoPendente = null;
      camposImportados = {};
      await chrome.storage.session.remove('extracaoSei');
      editandoContratoId = null;
      render();
    },
  });

  let secaoAtual = '';
  for (const f of CAMPOS_INVENTARIO) {
    if (f.key === 'alerta') continue;
    if (f.secao !== secaoAtual) {
      secaoAtual = f.secao;
      form.append(h('h3', { className: 'secao' }, secaoAtual));
    }
    let input;
    if (f.key === 'status') input = selectEl(STATUS, c[f.key], { name: f.key });
    else if (f.key === 'setor_responsavel') input = selectEl(SETORES, c[f.key], { name: f.key });
    else if (f.key === 'tipo_vigencia') input = selectEl(TIPOS_VIGENCIA, c[f.key], { name: f.key });
    else if (f.key === 'modalidade') input = selectEl(MODALIDADES, c[f.key], { name: f.key });
    else if (['objeto', 'objeto_aditado', 'observacoes', 'contatos'].includes(f.key)) input = h('textarea', { name: f.key, value: c[f.key] || '' });
    else if (['data_celebracao', 'inicio_vigencia', 'termino_vigencia', 'data_publicacao'].includes(f.key)) input = h('input', { name: f.key, type: 'date', value: c[f.key] || '' });
    else if (f.key === 'valor') input = h('input', { name: f.key, type: 'number', step: '0.01', value: c[f.key] ?? '' });
    else if (f.key === 'vigencia_meses') input = h('input', { name: f.key, type: 'number', min: 1, value: c[f.key] ?? 12 });
    else input = h('input', { name: f.key, type: 'text', value: c[f.key] || '' });
    form.append(h('div', { className: 'campo' }, h('label', {}, f.label), input));
  }

  if (existente) {
    form.append(h('div', { className: 'campo' }, h('label', {}, 'Doc SEI vinculador (auditoria)'), docAuditoriaInput));
  }
  form.append(h('div', { className: 'card-acoes', style: 'margin-top:10px;' },
    h('button', { className: 'btn prim', type: 'submit' }, 'Salvar'),
    h('button', { className: 'btn', type: 'button', onclick: () => { editandoContratoId = null; render(); } }, 'Cancelar')));

  const auditWrap = (existente?.log_auditoria || []).length
    ? h('div', { className: 'bloco' },
      h('h3', { className: 'secao' }, 'Trilha de auditoria (imutável)'),
      ...existente.log_auditoria.slice().reverse().map((l) =>
        h('div', { className: 'audit-row' },
          h('strong', {}, l.campo), ` · ${l.anterior || '—'} → ${l.novo || '—'}`,
          h('div', { className: 'meta' }, `${l.usuario} · ${l.em.slice(0, 16).replace('T', ' ')}${l.doc_sei ? ` · Doc ${l.doc_sei}` : ''}`))))
    : null;

  return [
    renderMsg(),
    extracaoCard,
    extracaoAviso,
    h('div', { className: 'card-topo', style: 'margin-bottom:6px;' },
      h('strong', {}, existente ? `Editar ${c.numero_contrato || 'contrato'}` : 'Novo contrato'),
      h('button', { className: 'btn mini', onclick: () => { editandoContratoId = null; render(); } }, 'Voltar')),
    form,
    auditWrap,
  ];
}

async function render() {
  const db = await carregar();
  conteudo.replaceChildren(...[await telas[abaAtual](db)].flat().filter(Boolean));
}

document.getElementById('abas').addEventListener('click', (e) => {
  const aba = e.target.dataset.aba;
  if (!aba) return;
  editandoContratoId = null;
  trocarAba(aba);
});

chrome.storage.session.get('sessaoSei').then((r) => {
  sessaoSei = r.sessaoSei || null;
  if (sessaoSei) document.getElementById('sessao').textContent = `${sessaoSei.usuario} · ${sessaoSei.unidade || ''}`;
});

chrome.storage.session.get('extracaoSei').then((r) => {
  if (!r.extracaoSei) return;
  extracaoPendente = r.extracaoSei;
  abaAtual = 'inventario';
  editandoContratoId = 'novo';
  document.querySelectorAll('#abas button').forEach((b) => b.classList.toggle('ativa', b.dataset.aba === abaAtual));
  render();
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'session' || !changes.extracaoSei?.newValue) return;
  extracaoPendente = changes.extracaoSei.newValue;
  camposImportados = {};
  abaAtual = 'inventario';
  editandoContratoId = 'novo';
  document.querySelectorAll('#abas button').forEach((b) => b.classList.toggle('ativa', b.dataset.aba === abaAtual));
  render();
});

onMudanca(render);
render();
