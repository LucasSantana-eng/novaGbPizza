const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'whatsapp-extensao', 'content.js'), 'utf8');

async function setup() {
    let number = '11999991234';
    let subtitle = '';
    let drawerName;
    let drawerNumbers = [];
    let isGroup = false;
    let onWait = () => {};
    let sendCount = 0;
    let iframe;
    const sent = [];
    const handlers = {};
    const app = { classList: { add() {}, remove() {} } };
    const input = { textContent: '', innerText: '', focus() {} };
    const send = { disabled: false, click() { sendCount++; } };
    const node = text => ({ textContent: text, getAttribute: attr => attr === 'title' ? text : null });
    const header = { querySelector: selector =>
        selector === '[data-testid="conversation-info-header-chat-subtitle"]' ? node(subtitle) : node(number) };
    const drawer = {
        querySelector: () => isGroup ? {} : null,
        querySelectorAll: selector => selector === 'span[title], h1, h2'
            ? [node(drawerName === undefined ? number : drawerName)] : drawerNumbers.map(node)
    };
    const body = { appendChild() {} };
    const document = {
        readyState: 'complete', body,
        querySelector(selector) {
            if (selector === '#app') return app;
            if (selector === '#main header') return header;
            if (selector === '[data-testid="contact-info-drawer"]') return drawer;
            if (selector.startsWith('#main footer [contenteditable')) return input;
            if (selector.startsWith('#main footer button')) return { closest: () => send };
            return null;
        },
        createElement(tag) {
            const node = { tag, classList: { toggle() {}, contains() { return false; } }, setAttribute() {},
                appendChild() {}, addEventListener() {},
                contentWindow: tag === 'iframe' ? { postMessage: message => sent.push(message) } : undefined };
            if (tag === 'iframe') iframe = node;
            return node;
        },
        execCommand(_cmd, _ui, text) { input.textContent = text; input.innerText = text; return true; }
    };
    const window = { addEventListener: (type, cb) => { handlers[type] = cb; } };
    const context = {
        document, window, chrome: { runtime: { getURL: name => `chrome-extension://extension/${name}` } },
        MutationObserver: class { observe() {} disconnect() {} },
        setTimeout: (fn, delay) => { if (delay === 150) onWait(); fn(); return 1; }, clearTimeout() {},
        console: { log() {}, error() {} }
    };
    vm.runInNewContext(source, context);
    await Promise.resolve();
    return {
        handlers, input, sent, iframe, getSendCount: () => sendCount,
        setNumber: value => { number = value; },
        setContact: (name, phone, phones, verifiedName = name) => {
            number = name; subtitle = phone; drawerNumbers = phones; drawerName = verifiedName;
        },
        setGroup: value => { isGroup = value; },
        setOnWait: fn => { onWait = fn; }
    };
}

test('não altera um rascunho existente e ignora mensagens de origem incorreta', async () => {
    const env = await setup();
    const data = { type: 'ENVIAR_RESUMO_PEDIDO', id: '1', texto: 'comanda',
        contato: { nome: '11999991234', telefone: '11999991234', confiavel: true } };
    await env.handlers.message({ source: env.iframe.contentWindow, origin: 'https://outro.example', data });
    assert.equal(env.sent.length, 0);
    env.input.textContent = env.input.innerText = 'texto do atendente';
    await env.handlers.message({ source: env.iframe.contentWindow, origin: 'chrome-extension://extension', data });
    assert.equal(env.input.innerText, 'texto do atendente');
    assert.equal(env.getSendCount(), 0);
    assert.match(env.sent[0].mensagem, /já contém texto/);
});

test('impede envio após troca de conversa e impede repetição do mesmo comando', async () => {
    const env = await setup();
    const data = { type: 'ENVIAR_RESUMO_PEDIDO', id: '1', texto: 'comanda',
        contato: { nome: '11999991234', telefone: '11999991234', confiavel: true } };
    env.setNumber('11888881234');
    await env.handlers.message({ source: env.iframe.contentWindow, origin: 'chrome-extension://extension', data });
    assert.equal(env.getSendCount(), 0);
    assert.match(env.sent[0].mensagem, /mesma conversa/);
    env.setNumber('11999991234');
    data.id = '2';
    await env.handlers.message({ source: env.iframe.contentWindow, origin: 'chrome-extension://extension', data });
    await env.handlers.message({ source: env.iframe.contentWindow, origin: 'chrome-extension://extension', data });
    assert.equal(env.getSendCount(), 1);
    assert.match(env.sent[1].mensagem, /Confira se a mensagem foi entregue/);
});

test('obtém nome e número do contato e só confirma destino com número também no cabeçalho', async () => {
    const env = await setup();
    env.setContact('Cliente Exemplo', '', ['+55 11 99999-1234']);
    env.iframe.onload();
    assert.equal(env.sent[0].nome, 'Cliente Exemplo');
    assert.equal(env.sent[0].telefone, '11999991234');
    assert.equal(env.sent[0].confiavel, false);

    env.setContact('Cliente Exemplo', '+55 11 99999-1234', ['+55 11 99999-1234']);
    env.iframe.onload();
    const contato = env.sent[1];
    assert.equal(contato.confiavel, true);
    await env.handlers.message({ source: env.iframe.contentWindow, origin: 'chrome-extension://extension',
        data: { type: 'ENVIAR_RESUMO_PEDIDO', id: 'named', texto: 'comanda', contato } });
    assert.equal(env.getSendCount(), 1);
});

test('não associa telefone ambíguo ou dados de outro contato e bloqueia grupos', async () => {
    const env = await setup();
    env.setContact('Cliente Exemplo', '', ['11999991234', '11888881234']);
    env.iframe.onload();
    assert.equal(env.sent[0].telefone, '');
    assert.equal(env.sent[0].confiavel, false);
    env.setContact('Cliente Exemplo', '', ['11999991234'], 'Outro contato');
    env.iframe.onload();
    assert.equal(env.sent[1].telefone, '');
    env.setContact('Cliente Exemplo', '11999991234', ['11999991234']);
    env.setGroup(true);
    env.iframe.onload();
    assert.equal(env.sent[2].telefone, '');
    assert.equal(env.sent[2].confiavel, false);
});

test('interrompe envio se a conversa deixar de ser verificável depois de inserir texto', async () => {
    const env = await setup();
    const contato = { nome: '11999991234', telefone: '11999991234', confiavel: true };
    env.setOnWait(() => env.setGroup(true));
    await env.handlers.message({ source: env.iframe.contentWindow, origin: 'chrome-extension://extension',
        data: { type: 'ENVIAR_RESUMO_PEDIDO', id: 'late-change', texto: 'comanda', contato } });
    assert.equal(env.getSendCount(), 0);
    assert.match(env.sent[0].mensagem, /não foi confirmado/);
});
