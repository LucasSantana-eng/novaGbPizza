/* ==========================================
   CONTEÚDO DO CONTENT SCRIPT
   Injeta painel lateral no WhatsApp Web
   ========================================== */

(function() {
  'use strict';

  // Evita duplicação do script
  if (window.SISTEMA_PEDIDOS_LOADED) {
    return;
  }
  window.SISTEMA_PEDIDOS_LOADED = true;

  /**
   * Aguarda um elemento estar disponível no DOM
   */
  function waitForElement(selector, timeout = 5000) {
    return new Promise((resolve, reject) => {
      const element = document.querySelector(selector);
      if (element) return resolve(element);

      const observer = new MutationObserver(() => {
        const element = document.querySelector(selector);
        if (element) {
          observer.disconnect();
          resolve(element);
        }
      });

      observer.observe(document.body, {
        childList: true,
        subtree: true,
      });

      setTimeout(() => {
        observer.disconnect();
        reject(new Error(`Elemento não encontrado: ${selector}`));
      }, timeout);
    });
  }

  /**
   * Cria o container da barra lateral
   */
  function createSidebar() {
    const sidebar = document.createElement('div');
    sidebar.id = 'sistema-pedidos-sidebar';

    // Cria o iframe que aponta para o formulário (v3.0 com autenticação)
    const iframeUrl = chrome.runtime.getURL('whatsapp-pedido-v3.html');
    const iframe = document.createElement('iframe');
    iframe.id = 'sistema-pedidos-iframe';
    iframe.src = iframeUrl;
    iframe.setAttribute('allow', 'clipboard-write; clipboard-read');

    sidebar.appendChild(iframe);

    // Cria botão de minimizar/expandir
    const toggleBtn = document.createElement('button');
    toggleBtn.id = 'sistema-pedidos-toggle-btn';
    toggleBtn.title = 'Fechar painel de pedidos';
    toggleBtn.setAttribute('aria-label', toggleBtn.title);
    toggleBtn.textContent = '✕';

    toggleBtn.addEventListener('click', () => {
      sidebar.classList.toggle('collapsed');
      toggleBtn.textContent = sidebar.classList.contains('collapsed') ? '🛒' : '✕';
      toggleBtn.title = sidebar.classList.contains('collapsed') 
        ? 'Abrir painel de pedidos' 
        : 'Fechar painel de pedidos';
      toggleBtn.setAttribute('aria-label', toggleBtn.title);
    });

    return { sidebar, iframe, toggleBtn };
  }

  function telefoneVisivel(texto) {
    const textoLimpo = String(texto || '').trim();
    if (!/^\+?[\d\s().-]+$/.test(textoLimpo)) return '';
    let digitos = textoLimpo.replace(/\D/g, '');
    if ((digitos.length === 12 || digitos.length === 13) && digitos.startsWith('55')) {
      digitos = digitos.slice(2);
    }
    return digitos.length === 10 || digitos.length === 11 ? digitos : '';
  }

  function extractContactInfo() {
    const header = document.querySelector('#main header');
    if (!header) return { nome: '', telefone: '' };
    const title = header.querySelector('[data-testid="conversation-info-header-chat-title"], [data-testid="conversation-header-title"], span[title]');
    const nome = (title?.getAttribute('title') || title?.textContent || '').trim();
    if (!nome) return { nome: '', telefone: '' };
    const drawer = document.querySelector('[data-testid="contact-info-drawer"]');
    const contatoConfirmado = drawer && [...drawer.querySelectorAll('span[title], h1, h2')].some(node =>
      (node.getAttribute('title') || node.textContent || '').trim() === nome);
    const headerNumber = telefoneVisivel(nome);
    const subtitle = header.querySelector('[data-testid="conversation-info-header-chat-subtitle"]');
    const subtitleNumber = telefoneVisivel(subtitle?.getAttribute('title') || subtitle?.textContent);
    const numeros = new Set();
    if (headerNumber) numeros.add(headerNumber);
    if (subtitleNumber && contatoConfirmado) numeros.add(subtitleNumber);
    if (contatoConfirmado) {
      drawer.querySelectorAll('span[dir="ltr"], span[title], span[aria-label]').forEach(node => {
        [node.getAttribute('title'), node.getAttribute('aria-label'), node.textContent]
          .map(telefoneVisivel).filter(Boolean).forEach(numero => numeros.add(numero));
      });
    }
    const grupo = document.querySelector('[data-testid="group-info-drawer"]')
      || drawer?.querySelector('[data-testid="group-info"], [data-testid="group-participants"]');
    const telefone = !grupo && numeros.size === 1 ? [...numeros][0] : '';
    return {
      nome,
      telefone,
      confiavel: Boolean(contatoConfirmado && !grupo && telefone && (headerNumber === telefone || subtitleNumber === telefone))
    };
  }

  /**
   * Envia informações de contato para o iframe
   */
  function sendContactInfoToIframe(iframe, origin) {
    const contactInfo = extractContactInfo();
    iframe.contentWindow.postMessage({ type: 'ATUALIZAR_CONTATO', ...contactInfo }, origin);
  }

  /**
   * Monitora mudanças na conversa ativa
   */
  function monitorConversationChanges(iframe, origin) {
    let lastContact = '';
    let timer;
    const observer = new MutationObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        const currentContact = JSON.stringify(extractContactInfo());
        if (currentContact !== lastContact) {
          lastContact = currentContact;
          sendContactInfoToIframe(iframe, origin);
        }
      }, 150);
    });
    observer.observe(document.querySelector('#app'), { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['title', 'aria-label'] });
    sendContactInfoToIframe(iframe, origin);
    return observer;
  }

  /**
   * Escuta mensagens vindas do iframe
   */
  function setupMessageListener(iframe, origin) {
    const resultados = new Map();
    window.addEventListener('message', async (event) => {
      if (event.source !== iframe.contentWindow || event.origin !== origin || event.data?.type !== 'ENVIAR_RESUMO_PEDIDO') return;
      const { id, texto, contato } = event.data;
      if (typeof id !== 'string' || typeof texto !== 'string' || !texto || texto.length > 20000) return;
      const responder = mensagem => iframe.contentWindow.postMessage({ type: 'RESULTADO_COMANDA', id, mensagem }, origin);
      if (resultados.has(id)) return responder(resultados.get(id));
      resultados.set(id, 'A comanda está sendo preparada; confira a conversa.');
      let mensagem;
      try {
        const atual = extractContactInfo();
        if (!contato?.confiavel || !atual.confiavel || !contato.nome || !contato.telefone || atual.nome !== contato.nome || atual.telefone !== contato.telefone) {
          mensagem = 'Não foi possível confirmar a mesma conversa e telefone. Copie a comanda e envie manualmente.';
        } else {
          const input = document.querySelector('#main footer [contenteditable="true"][role="textbox"]');
          if (!input || (input.innerText || input.textContent).trim()) {
            mensagem = 'A caixa de mensagem não está disponível ou já contém texto. Copie a comanda e envie manualmente.';
          } else {
            input.focus();
            const inserted = document.execCommand('insertText', false, texto);
            await new Promise(resolve => setTimeout(resolve, 150));
            const current = extractContactInfo();
            const send = document.querySelector('#main footer button[aria-label="Enviar"], #main footer [data-testid="send"]')?.closest('button');
            if (!inserted || document.querySelector('#main footer [contenteditable="true"][role="textbox"]') !== input
                || (input.innerText || input.textContent).trim() !== texto.trim() || !current.confiavel
                || current.nome !== contato.nome || current.telefone !== contato.telefone || !send || send.disabled) {
              mensagem = 'Confira a conversa e a caixa de mensagem; o envio automático não foi confirmado.';
            } else {
              send.click();
              mensagem = 'Envio da comanda acionado no WhatsApp. Confira se a mensagem foi entregue.';
            }
          }
        }
      } catch (error) {
        console.error('Erro ao preparar comanda no WhatsApp:', error);
        mensagem = 'Não foi possível enviar a comanda automaticamente. Copie e envie manualmente.';
      }
      resultados.set(id, mensagem);
      responder(mensagem);
    });
  }

  /**
   * Inicializa a extensão
   */
  async function init() {
    try {
      // Aguarda o elemento raiz do WhatsApp estar disponível
      await waitForElement('#app', 10000);

      // Cria a barra lateral
      const { sidebar, iframe, toggleBtn } = createSidebar();

      const origin = chrome.runtime.getURL('').replace(/\/$/, '');
      setupMessageListener(iframe, origin);
      let observer;
      iframe.onload = () => {
        if (observer) observer.disconnect();
        observer = monitorConversationChanges(iframe, origin);
      };
      document.body.appendChild(sidebar);
      document.body.appendChild(toggleBtn);

      // Adiciona classe ao app do WhatsApp quando o painel está visível
      const appContainer = document.querySelector('#app');
      if (appContainer) {
        appContainer.classList.add('whatsapp-with-sidebar');
      }

      // Atualiza classe quando o painel é toggle
      toggleBtn.addEventListener('click', () => {
        if (sidebar.classList.contains('collapsed')) {
          appContainer?.classList.remove('whatsapp-with-sidebar');
        } else {
          appContainer?.classList.add('whatsapp-with-sidebar');
        }
      });

      console.log('✅ Painel de pedidos inicializado com sucesso');
    } catch (error) {
      console.error('❌ Erro ao inicializar painel de pedidos:', error);
    }
  }

  // Inicia quando o DOM está pronto
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
