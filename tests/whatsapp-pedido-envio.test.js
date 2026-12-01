const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const extension = path.join(__dirname, '..', 'whatsapp-extensao');
const source = fs.readFileSync(path.join(extension, 'whatsapp-pedido-v3.js'), 'utf8');

function setup() {
    const stored = new Map();
    const elements = new Map();
    const listeners = {};
    const parent = { postMessage: (...args) => listeners.posted.push(args) };
    listeners.posted = [];
    const element = id => {
        if (!elements.has(id)) elements.set(id, {
            value: '', textContent: '', hidden: false, disabled: false, style: {},
            addEventListener() {}, focus() { this.focused = true; }
        });
        return elements.get(id);
    };
    const localStorage = {
        getItem: key => stored.get(key) || null,
        setItem: (key, value) => stored.set(key, value),
        removeItem: key => stored.delete(key)
    };
    const context = {
        window: { parent, addEventListener: (type, cb) => { listeners[type] = cb; } },
        document: { readyState: 'loading', addEventListener() {}, getElementById: element, querySelectorAll: () => [] },
        localStorage, crypto: { randomUUID: () => 'f36b877c-82db-4a57-9509-453a797e04ec' },
        console: { log() {}, error() {}, warn() {} }, setInterval() {}, setTimeout() {},
        alert() {}, confirm: () => false
    };
    vm.runInNewContext(source, context);
    const app = context.window.app;
    app.sessao = { id: 2 };
    const limparReal = app.limpar.bind(app);
    const order = {
        tipo: 'RETIRADA', cliente: { nome: 'Ana', telefone: '(11) 99999-1234' },
        endereco: null, itens: [{ nome: 'Suco', quantidade: 1, preco: 10, subtotal: 10 }],
        pagamento: { metodo: 'PIX', valor_recebido: null }, observacoes: '', total: 10
    };
    app.getFormData = () => order;
    app.validarPedido = () => ({ valido: true });
    app.atualizarCardapio = async () => true;
    app.validarItensCardapio = () => true;
    app.limpar = () => { order.cliente.nome = ''; };
    app.salvarRascunho = () => true;
    return { app, order, element, stored, listeners, parent, context, limparReal };
}

test('repete o mesmo pedido após falha ambígua, sem guardar PIN ou sobrescrever alterações', async () => {
    const { app, order, element, stored } = setup();
    const calls = [];
    app.supabase = { getSessaoAtiva: () => app.sessao, salvarPedido: async (data, id, employee) => {
        calls.push({ data: JSON.parse(JSON.stringify(data)), id, employee });
        if (calls.length === 1) throw new Error('Rede indisponível');
        return { id: 42, whatsappRequestId: id };
    } };
    await app.enviarPedido();
    assert.ok(stored.has('whatsapp_pedido_pendente_v3'));
    assert.ok(!stored.get('whatsapp_pedido_pendente_v3').includes('"pin"'));
    order.cliente.nome = 'Editado';
    await app.enviarPedido();
    assert.equal(calls[0].id, calls[1].id);
    assert.equal(calls[1].employee, '2');
    assert.deepEqual(calls[0].data, calls[1].data);
    assert.equal(calls[1].data.cliente.nome, 'Ana');
    assert.equal(order.cliente.nome, 'Editado');
    assert.equal(stored.has('whatsapp_pedido_pendente_v3'), false);
    assert.match(stored.get('whatsapp_comanda_v3'), /Pedido Nº 42/);
    assert.match(element('pedidoStatus').textContent, /copie a comanda/i);
});

test('não lança novo pedido com outro funcionário nem libera uma pendência ambígua por erro posterior', async () => {
    const { app, element, stored } = setup();
    let calls = 0;
    app.supabase = { getSessaoAtiva: () => app.sessao, salvarPedido: async () => {
        calls++;
        if (calls === 1) throw new Error('timeout');
        const error = new Error('PIN inválido');
        error.status = 400;
        throw error;
    } };
    await app.enviarPedido();
    app.sessao.id = 3;
    await app.enviarPedido();
    assert.equal(calls, 1);
    assert.ok(stored.has('whatsapp_pedido_pendente_v3'));
    app.sessao.id = 2;
    await app.enviarPedido();
    assert.equal(calls, 2);
    assert.ok(stored.has('whatsapp_pedido_pendente_v3'));
});

test('orienta instalar a função quando a primeira tentativa recebe 404', async () => {
    const { app, element, stored } = setup();
    app.supabase = { getSessaoAtiva: () => app.sessao, salvarPedido: async () => {
        const error = new Error('API Error: 404');
        error.status = 404;
        throw error;
    } };
    await app.enviarPedido();
    assert.equal(stored.has('whatsapp_pedido_pendente_v3'), false);
    assert.match(element('pedidoStatus').textContent, /script SQL/);
});

test('aceita contato apenas da janela pai e não substitui campos já preenchidos', () => {
    const { app, element, listeners, parent } = setup();
    app.setupEventListeners();
    element('clienteNome').value = 'Nome digitado';
    listeners.message({ origin: 'https://outro.example', source: parent, data: { type: 'ATUALIZAR_CONTATO', nome: 'Ana', telefone: '11999991234' } });
    assert.equal(app.contatoAtual, null);
    listeners.message({ origin: 'https://web.whatsapp.com', source: parent, data: { type: 'ATUALIZAR_CONTATO', nome: 'Ana', telefone: '11999991234' } });
    assert.equal(element('clienteNome').value, 'Nome digitado');
    assert.equal(element('clienteTelefone').value, '(11) 99999-1234');
});

test('preenche contato atual, preserva dados editados e só substitui mediante confirmação', () => {
    const { app, element, listeners, parent, context } = setup();
    app.setupEventListeners();
    const update = (nome, telefone) => listeners.message({
        origin: 'https://web.whatsapp.com', source: parent,
        data: { type: 'ATUALIZAR_CONTATO', nome, telefone, confiavel: false }
    });
    update('Ana', '11999991234');
    assert.equal(element('clienteNome').value, 'Ana');
    assert.equal(element('clienteTelefone').value, '(11) 99999-1234');
    update('Bia', '11888881234');
    assert.equal(element('clienteNome').value, 'Ana');
    app.preencherContatoAtual(true);
    assert.equal(element('clienteNome').value, 'Ana');
    context.confirm = () => true;
    app.preencherContatoAtual(true);
    assert.equal(element('clienteNome').value, 'Bia');
    assert.equal(element('clienteTelefone').value, '(11) 88888-1234');
    update('Outro', '');
    app.preencherContatoAtual(true);
    assert.equal(element('clienteNome').value, 'Outro');
    assert.equal(element('clienteTelefone').value, '');
    assert.match(element('contatoStatus').textContent, /Telefone não visível/);
});

test('mantém dados da conversa atual para o próximo pedido depois de limpar o formulário', () => {
    const { app, element, context, limparReal } = setup();
    app.contatoAtual = { nome: 'Ana', telefone: '11999991234', confiavel: true };
    app.renderizarItens = () => {};
    app.calcularTotais = () => {};
    app.atualizarSecaoTroco = () => {};
    context.document.querySelector = () => ({ checked: false });
    limparReal();
    assert.equal(element('clienteNome').value, 'Ana');
    assert.equal(element('clienteTelefone').value, '(11) 99999-1234');
});

test('não envia comanda quando telefone ou identidade da conversa não puderem ser confirmados', () => {
    const { app, element, listeners } = setup();
    app.enviarResumoWhatsApp('comanda', { id: 'pedido', pedido: { cliente: { telefone: '(11) 99999-1234' } }, contato: { nome: 'Ana', telefone: '11999991234', confiavel: false } });
    assert.equal(listeners.posted.length, 0);
    assert.match(element('pedidoStatus').textContent, /manualmente/);
});

test('após confirmação do pedido pede envio da comanda para o contato verificado', async () => {
    const { app, order, listeners, stored } = setup();
    app.contatoAtual = { nome: 'Ana', telefone: '11999991234', confiavel: true };
    app.supabase = {
        getSessaoAtiva: () => app.sessao,
        salvarPedido: async (pedido, id) => ({ id: 42, whatsappRequestId: id }),
        avisarPedidoConfirmado: async () => {}
    };
    await app.enviarPedido();
    assert.equal(stored.has('whatsapp_pedido_pendente_v3'), false);
    assert.equal(listeners.posted.length, 1);
    const [message, origin] = listeners.posted[0];
    assert.equal(origin, 'https://web.whatsapp.com');
    assert.equal(message.type, 'ENVIAR_RESUMO_PEDIDO');
    assert.equal(message.contato.telefone, order.cliente.telefone.replace(/\D/g, ''));
    assert.match(message.texto, /Pedido Nº 42/);
});

test('formata comanda de delivery com data confirmada, itens, detalhes e pagamento', () => {
    const { app } = setup();
    const pedido = {
        tipo: 'DELIVERY', cliente: { nome: 'Ana', telefone: '(11) 99999-1234' },
        endereco: { rua: 'Rua A', numero: '10', complemento: 'Casa 2', bairro: 'Centro', ponto_referencia: 'Praça', taxa: 9 },
        itens: [
            { nome: 'Pizza Família', quantidade: 2, preco: 65, subtotal: 130,
                pizza: { sabores: ['s:Americana', 's:Atum'], acrescimos: ['Borda'] }, descricao: 'Sem cebola' }
        ],
        pagamento: { metodo: 'CARTAO', valor_recebido: null }, observacoes: 'Entregar na portaria', total: 139
    };
    const resumo = app.formatarResumo(pedido, { id: 42, at: new Date(2026, 10, 23, 21, 41).getTime(), sub: 130, taxa: 9, total: 139 });
    assert.match(resumo, /Pedido Nº 42\nfeito em 23\/11\/2026 21:41/);
    assert.match(resumo, /Ana[\s\S]*\(11\) 99999-1234[\s\S]*Rua A, 10[\s\S]*Complemento: Casa 2[\s\S]*Centro[\s\S]*Ponto de referência: Praça/);
    assert.match(resumo, /2 x Pizza Família\n- Americana\n- Atum\n- Acréscimo: Borda\n- Sem cebola\n2 x R\$ 65,00 = R\$ 130,00/);
    assert.match(resumo, /Subtotal: R\$ 130,00\nTaxa de entrega: R\$ 9,00\n\nValor final: R\$ 139,00/);
    assert.match(resumo, /Forma de pagamento\n\nCartão: R\$ 139,00/);
    assert.match(resumo, /Observações: Entregar na portaria/);
    assert.doesNotMatch(resumo, /Cartão de crédito|Troco/);
});

test('formata retirada e informa troco sem inventar data de confirmação', () => {
    const { app } = setup();
    const resumo = app.formatarResumo({
        tipo: 'RETIRADA', cliente: { nome: 'Ana', telefone: '11999991234' }, endereco: null,
        itens: [{ nome: 'Suco', quantidade: 2, preco: 10, subtotal: 20 }],
        pagamento: { metodo: 'DINHEIRO', valor_recebido: 50 }, total: 20, observacoes: ''
    }, { id: 3 });
    assert.match(resumo, /Retirada no local/);
    assert.match(resumo, /Dinheiro: R\$ 20,00\nReceber: R\$ 50,00\nTroco: R\$ 30,00/);
    assert.doesNotMatch(resumo, /feito em|Endereço de entrega|Taxa de entrega/);
});

test('valida o cardápio antes de criar pedido, sem modificar pendências já existentes', async () => {
    const { app, element, stored } = setup();
    let calls = 0;
    app.mostrarErro = text => { element('pedidoStatus').textContent = text; };
    app.validarItensCardapio = () => false;
    app.supabase = { getSessaoAtiva: () => app.sessao, salvarPedido: async () => { calls++; } };
    await app.enviarPedido();
    assert.equal(calls, 0);
    assert.equal(stored.has('whatsapp_pedido_pendente_v3'), false);
    assert.match(element('pedidoStatus').textContent, /cardápio mudou/i);

    stored.set('whatsapp_pedido_pendente_v3', JSON.stringify({
        id: 'existing', funcionario: '2', pedido: app.getFormData(), contato: null
    }));
    app.atualizarCardapio = async () => { throw new Error('não deve consultar'); };
    app.supabase.salvarPedido = async (pedido, id) => { calls++; return { id: 4, whatsappRequestId: id }; };
    app.supabase.avisarPedidoConfirmado = async () => {};
    await app.enviarPedido();
    assert.equal(calls, 1);
    assert.equal(stored.has('whatsapp_pedido_pendente_v3'), false);
});

test('notifica somente após confirmação e falha do aviso não desfaz o pedido', async () => {
    const { app, element, stored } = setup();
    const events = [];
    app.supabase = {
        getSessaoAtiva: () => app.sessao,
        salvarPedido: async (pedido, id) => { events.push('salvo'); return { id: 4, whatsappRequestId: id }; },
        avisarPedidoConfirmado: async () => { events.push('aviso'); throw new Error('offline'); }
    };
    await app.enviarPedido();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(events, ['salvo', 'aviso']);
    assert.equal(stored.has('whatsapp_pedido_pendente_v3'), false);
    assert.match(element('impressaoStatus').textContent, /confirmado.*falhou/i);
});

test('não notifica quando a confirmação do pedido é desconhecida', async () => {
    const { app } = setup();
    let notifications = 0;
    app.supabase = {
        getSessaoAtiva: () => app.sessao,
        salvarPedido: async () => { throw new Error('timeout'); },
        avisarPedidoConfirmado: async () => { notifications++; }
    };
    await app.enviarPedido();
    assert.equal(notifications, 0);
});

test('abre o endereço e destaca o campo obrigatório ao tentar lançar delivery', async () => {
    const { app, element } = setup();
    app.validarPedido = () => ({ valido: false, erro: 'Rua obrigatória', campo: 'enderecoRua' });
    app.mostrarErro = text => { element('pedidoStatus').textContent = text; };
    app.supabase = { getSessaoAtiva: () => app.sessao, salvarPedido: async () => { throw new Error('não deve lançar'); } };
    await app.enviarPedido();
    assert.equal(element('detalhesEndereco').open, true);
    assert.equal(element('enderecoRua').focused, true);
    assert.match(element('pedidoStatus').textContent, /Rua obrigatória/);
});

test('sessão expirada impede envio sem criar uma pendência', async () => {
    const { app, element, stored } = setup();
    let calls = 0;
    app.supabase = { getSessaoAtiva: () => null, salvarPedido: async () => { calls++; } };
    app.mostrarErro = text => { element('pedidoStatus').textContent = text; };
    await app.enviarPedido();
    assert.equal(calls, 0);
    assert.equal(stored.has('whatsapp_pedido_pendente_v3'), false);
    assert.match(element('pedidoStatus').textContent, /Entre novamente/);
});

test('expiração antes da requisição remove somente pendência nova, preservando tentativa anterior', async () => {
    const { app, element, stored } = setup();
    app.supabase = {
        getSessaoAtiva: () => app.sessao,
        salvarPedido: async () => { const error = new Error('Sessão expirada'); error.code = 'SESSION_EXPIRED'; throw error; }
    };
    await app.enviarPedido();
    assert.equal(stored.has('whatsapp_pedido_pendente_v3'), false);
    assert.match(element('pedidoStatus').textContent, /Entre novamente/);
    stored.set('whatsapp_pedido_pendente_v3', JSON.stringify({
        id: 'existing', funcionario: '2', pedido: app.getFormData(), contato: null
    }));
    await app.enviarPedido();
    assert.equal(stored.has('whatsapp_pedido_pendente_v3'), true);
});
