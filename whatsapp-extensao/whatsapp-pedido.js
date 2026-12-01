/* ==========================================
   LÓGICA DO FORMULÁRIO DE PEDIDOS
   ========================================== */

(function() {
  'use strict';

  // ==================== CONFIGURAÇÃO ====================
  // 🔧 SUBSTITUA ESTES VALORES COM OS DADOS DO SEU SISTEMA:
  const CONFIG = {
    // URL base do seu sistema (ex: http://localhost:3000, https://seusite.com)
    API_BASE_URL: 'http://localhost:3000',
    
    // Endpoint para salvar pedidos (POST JSON)
    // Deve retornar: { success: true, pedidoId: "uuid" }
    API_ENDPOINT_PEDIDOS: '/api/pedidos/whatsapp',
    
    // Versão da API (para futuras migrações)
    API_VERSION: 'v1'
  };

  // ==================== ESTADO DA APLICAÇÃO ====================
  const app = {
    servicoAtivo: 'DELIVERY',
    itens: [],
    
    getFormData: function() {
      return {
        tipo: this.servicoAtivo,
        cliente: {
          nome: document.getElementById('clienteNome').value.trim(),
          telefone: document.getElementById('clienteTelefone').value.trim()
        },
        endereco: this.servicoAtivo === 'DELIVERY' ? {
          rua: document.getElementById('enderecoRua').value.trim(),
          numero: document.getElementById('enderecoNumero').value.trim(),
          complemento: document.getElementById('enderecoComplemento').value.trim(),
          bairro: document.getElementById('enderecoBairro').value.trim(),
          ponto_referencia: document.getElementById('enderecoPonto').value.trim(),
          taxa: parseFloat(document.getElementById('taxaEntrega').value) || 0
        } : null,
        itens: this.itens,
        pagamento: {
          metodo: document.querySelector('input[name="pagamento"]:checked').value,
          valor_recebido: document.getElementById('valorRecebido').value ? 
            parseFloat(document.getElementById('valorRecebido').value) : null
        },
        observacoes: document.getElementById('observacoes').value.trim(),
        criado_em: new Date().toISOString()
      };
    },

    validarPedido: function() {
      const data = this.getFormData();
      
      if (!data.cliente.nome) {
        return { valido: false, erro: 'Nome do cliente é obrigatório' };
      }
      if (!data.cliente.telefone) {
        return { valido: false, erro: 'Telefone do cliente é obrigatório' };
      }
      
      if (data.tipo === 'DELIVERY') {
        if (!data.endereco.rua) {
          return { valido: false, erro: 'Rua é obrigatória para Delivery' };
        }
        if (!data.endereco.numero) {
          return { valido: false, erro: 'Número é obrigatório para Delivery' };
        }
        if (!data.endereco.bairro) {
          return { valido: false, erro: 'Bairro é obrigatório para Delivery' };
        }
      }
      
      if (data.itens.length === 0) {
        return { valido: false, erro: 'Adicione pelo menos um item ao pedido' };
      }
      
      return { valido: true };
    },

    calcularTotais: function() {
      const subtotal = this.itens.reduce((acc, item) => {
        return acc + ((item.preco || 0) * (item.quantidade || 1));
      }, 0);
      
      const taxa = this.servicoAtivo === 'DELIVERY' ? 
        (parseFloat(document.getElementById('taxaEntrega').value) || 0) : 0;
      
      return {
        subtotal,
        taxa,
        total: subtotal + taxa
      };
    },

    salvarNoLocalStorage: function() {
      try {
        const data = this.getFormData();
        localStorage.setItem('pedido_rascunho', JSON.stringify(data));
        localStorage.setItem('itens_rascunho', JSON.stringify(this.itens));
      } catch (error) {
        console.warn('Erro ao salvar rascunho:', error);
      }
    },

    carregarDoLocalStorage: function() {
      try {
        const rascunho = localStorage.getItem('pedido_rascunho');
        const itensRascunho = localStorage.getItem('itens_rascunho');
        
        if (rascunho) {
          const data = JSON.parse(rascunho);
          
          document.getElementById('clienteNome').value = data.cliente.nome || '';
          document.getElementById('clienteTelefone').value = data.cliente.telefone || '';
          
          if (data.tipo === 'DELIVERY') {
            document.getElementById('enderecoRua').value = data.endereco?.rua || '';
            document.getElementById('enderecoNumero').value = data.endereco?.numero || '';
            document.getElementById('enderecoComplemento').value = data.endereco?.complemento || '';
            document.getElementById('enderecoBairro').value = data.endereco?.bairro || '';
            document.getElementById('enderecoPonto').value = data.endereco?.ponto_referencia || '';
            document.getElementById('taxaEntrega').value = data.endereco?.taxa || '';
          }
          
          document.getElementById('observacoes').value = data.observacoes || '';
          
          if (data.pagamento?.metodo) {
            document.querySelector(`input[name="pagamento"][value="${data.pagamento.metodo}"]`).checked = true;
          }
        }
        
        if (itensRascunho) {
          this.itens = JSON.parse(itensRascunho);
        }
      } catch (error) {
        console.warn('Erro ao carregar rascunho:', error);
      }
    },

    limpar: function() {
      this.itens = [];
      document.getElementById('clienteNome').value = '';
      document.getElementById('clienteTelefone').value = '';
      document.getElementById('enderecoRua').value = '';
      document.getElementById('enderecoNumero').value = '';
      document.getElementById('enderecoComplemento').value = '';
      document.getElementById('enderecoBairro').value = '';
      document.getElementById('enderecoPonto').value = '';
      document.getElementById('taxaEntrega').value = '';
      document.getElementById('valorRecebido').value = '';
      document.getElementById('observacoes').value = '';
      document.querySelector('input[name="pagamento"][value="DINHEIRO"]').checked = true;
      
      localStorage.removeItem('pedido_rascunho');
      localStorage.removeItem('itens_rascunho');
      
      this.renderizarItens();
      atualizarTotais();
    }
  };

  // ==================== FORMATAÇÃO ====================
  
  /**
   * Formata telefone para (XX) XXXXX-XXXX
   */
  function formatarTelefone(value) {
    const digits = value.replace(/\D/g, '').slice(0, 11);
    if (digits.length <= 2) return digits;
    if (digits.length <= 7) return `(${digits.slice(0, 2)}) ${digits.slice(2)}`;
    return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`;
  }

  /**
   * Formata valor monetário
   */
  function formatarMoeda(value) {
    const num = parseFloat(value) || 0;
    return new Intl.NumberFormat('pt-BR', {
      style: 'currency',
      currency: 'BRL'
    }).format(num);
  }

  /**
   * Gera resumo formatado em Markdown do WhatsApp
   */
  function gerarResumo() {
    const data = app.getFormData();
    const { subtotal, taxa, total } = app.calcularTotais();
    
    let resumo = '*📋 RESUMO DO PEDIDO*\n\n';
    
    resumo += `*Tipo:* ${data.tipo === 'DELIVERY' ? '🚗 Delivery' : '🏪 Retirada'}\n`;
    resumo += `*Cliente:* ${data.cliente.nome}\n`;
    resumo += `*Telefone:* ${data.cliente.telefone}\n\n`;
    
    if (data.tipo === 'DELIVERY') {
      resumo += '*📍 Endereço de Entrega:*\n';
      resumo += `${data.endereco.rua}, ${data.endereco.numero}`;
      if (data.endereco.complemento) resumo += ` - ${data.endereco.complemento}`;
      resumo += `\n${data.endereco.bairro}`;
      if (data.endereco.ponto_referencia) resumo += ` - Próximo a ${data.endereco.ponto_referencia}`;
      resumo += '\n\n';
    }
    
    resumo += '*🛒 Itens:*\n';
    for (const item of data.itens) {
      const subtotalItem = item.preco * item.quantidade;
      resumo += `${item.quantidade}x ${item.descricao} - ${formatarMoeda(subtotalItem)}\n`;
    }
    
    resumo += `\n*Subtotal:* ${formatarMoeda(subtotal)}\n`;
    if (data.tipo === 'DELIVERY' && taxa > 0) {
      resumo += `*Taxa de Entrega:* ${formatarMoeda(taxa)}\n`;
    }
    resumo += `*TOTAL: ${formatarMoeda(total)}*\n\n`;
    
    resumo += `*Pagamento:* ${data.pagamento.metodo}\n`;
    if (data.pagamento.valor_recebido) {
      const troco = data.pagamento.valor_recebido - total;
      resumo += `*Troco:* ${formatarMoeda(troco)}\n`;
    }
    
    if (data.observacoes) {
      resumo += `\n*Observações:* ${data.observacoes}\n`;
    }
    
    return resumo;
  }

  // ==================== INTERFACE ====================

  /**
   * Renderiza lista de itens
   */
  function renderizarItens() {
    const container = document.getElementById('listaItens');
    container.innerHTML = '';
    
    app.itens.forEach((item, index) => {
      const subtotalItem = item.preco * item.quantidade;
      
      const itemBox = document.createElement('div');
      itemBox.className = 'item-box';
      itemBox.innerHTML = `
        <div class="item-row">
          <input type="number" class="input-field item-qty" value="${item.quantidade}" min="1" data-index="${index}" data-field="quantidade" placeholder="Qty">
          <input type="text" class="input-field item-name" value="${item.descricao}" data-index="${index}" data-field="descricao" placeholder="Descrição/Sabor">
          <input type="number" class="input-field item-price" value="${item.preco.toFixed(2)}" step="0.01" min="0" data-index="${index}" data-field="preco" placeholder="R$ 0.00">
          <button type="button" class="btn btn-secondary item-remove" data-index="${index}">✕</button>
        </div>
        <div class="item-subtotal">Subtotal: ${formatarMoeda(subtotalItem)}</div>
      `;
      
      container.appendChild(itemBox);
    });
  }

  /**
   * Atualiza totais exibidos
   */
  function atualizarTotais() {
    const { subtotal, taxa, total } = app.calcularTotais();
    
    document.getElementById('subtotalValue').textContent = formatarMoeda(subtotal);
    document.getElementById('totalValue').textContent = formatarMoeda(total);
    
    const rowTaxa = document.getElementById('rowTaxaEntrega');
    if (app.servicoAtivo === 'DELIVERY' && taxa > 0) {
      rowTaxa.style.display = 'flex';
      document.getElementById('taxaEntregaValue').textContent = formatarMoeda(taxa);
    } else {
      rowTaxa.style.display = 'none';
    }
    
    app.salvarNoLocalStorage();
  }

  /**
   * Alterna o tipo de serviço
   */
  function alterarTipoServico(novoTipo) {
    app.servicoAtivo = novoTipo;
    
    document.querySelectorAll('.service-btn').forEach(btn => {
      btn.classList.remove('active');
      if (btn.dataset.service === novoTipo) {
        btn.classList.add('active');
      }
    });
    
    const secaoEndereco = document.getElementById('secaoEndereco');
    if (novoTipo === 'DELIVERY') {
      secaoEndereco.style.display = 'block';
    } else {
      secaoEndereco.style.display = 'none';
    }
    
    app.salvarNoLocalStorage();
    atualizarTotais();
  }

  /**
   * Alterna visibilidade do campo de troco
   */
  function alterarFormaPagamento(metodo) {
    const secaoTroco = document.getElementById('secaoTroco');
    if (metodo === 'DINHEIRO') {
      secaoTroco.style.display = 'block';
    } else {
      secaoTroco.style.display = 'none';
      document.getElementById('valorRecebido').value = '';
    }
  }

  /**
   * Calcula e exibe o troco
   */
  function atualizarTroco() {
    const { total } = app.calcularTotais();
    const valorRecebido = parseFloat(document.getElementById('valorRecebido').value) || 0;
    const infoTroco = document.getElementById('infoTroco');
    
    if (valorRecebido > 0 && valorRecebido >= total) {
      const troco = valorRecebido - total;
      infoTroco.textContent = `✓ Troco: ${formatarMoeda(troco)}`;
      infoTroco.className = 'change-info positive';
    } else if (valorRecebido > 0 && valorRecebido < total) {
      const falta = total - valorRecebido;
      infoTroco.textContent = `⚠ Faltam: ${formatarMoeda(falta)}`;
      infoTroco.className = 'change-info negative';
    } else {
      infoTroco.textContent = '';
      infoTroco.className = 'change-info';
    }
  }

  // ==================== SALVAMENTO EM BANCO ====================

  /**
   * 🔧 INTEGRAÇÃO COM BANCO DE DADOS
   * Esta função envia o pedido para sua API
   * 
   * Esperado:
   * - POST para: CONFIG.API_BASE_URL + CONFIG.API_ENDPOINT_PEDIDOS
   * - Body: JSON com dados do pedido (estrutura abaixo)
   * - Response: { success: true, pedidoId: "uuid" }
   * 
   * Se sua API usa campo diferente ou estrutura diferente,
   * adapte o objeto "dadosPedido" abaixo conforme necessário.
   */
  async function salvarPedidoNoBanco(dadosPedido) {
    try {
      // Log para debug
      console.log('📤 Enviando pedido para o servidor:', dadosPedido);
      
      // Monta a URL da API
      const url = CONFIG.API_BASE_URL + CONFIG.API_ENDPOINT_PEDIDOS;
      
      // Realiza a requisição POST
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-API-Version': CONFIG.API_VERSION
        },
        body: JSON.stringify(dadosPedido)
      });
      
      // Valida a resposta
      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Erro ${response.status}: ${errorText}`);
      }
      
      const result = await response.json();
      
      if (result.success) {
        console.log('✅ Pedido salvo com sucesso! ID:', result.pedidoId);
        return {
          sucesso: true,
          pedidoId: result.pedidoId,
          mensagem: 'Pedido enviado com sucesso!'
        };
      } else {
        throw new Error(result.erro || 'Erro desconhecido ao salvar pedido');
      }
    } catch (error) {
      console.error('❌ Erro ao salvar pedido:', error);
      return {
        sucesso: false,
        erro: error.message || 'Erro ao conectar com o servidor',
        mensagem: 'Erro ao enviar pedido. Tente novamente.'
      };
    }
  }

  /**
   * Envia o resumo do pedido de volta para o WhatsApp
   */
  function enviarResumoParaWhatsApp(resumo) {
    try {
      window.parent.postMessage({
        type: 'ENVIAR_RESUMO_PEDIDO',
        texto: resumo
      }, '*');
      
      console.log('✓ Resumo enviado para o WhatsApp');
    } catch (error) {
      console.error('Erro ao enviar resumo para WhatsApp:', error);
    }
  }

  // ==================== EVENTOS ====================

  /**
   * Inicializa os event listeners
   */
  function inicializarEventos() {
    // Tipo de serviço
    document.querySelectorAll('.service-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        alterarTipoServico(btn.dataset.service);
      });
    });

    // Adicionar item
    document.getElementById('btnAdicionarItem').addEventListener('click', () => {
      app.itens.push({
        quantidade: 1,
        descricao: '',
        preco: 0
      });
      renderizarItens();
      atualizarTotais();
    });

    // Eventos de mudança em campos de itens
    document.getElementById('listaItens').addEventListener('change', (e) => {
      if (e.target.classList.contains('item-qty') || 
          e.target.classList.contains('item-name') || 
          e.target.classList.contains('item-price')) {
        
        const index = parseInt(e.target.dataset.index);
        const field = e.target.dataset.field;
        
        if (field === 'quantidade') {
          app.itens[index].quantidade = Math.max(1, parseInt(e.target.value) || 1);
        } else if (field === 'descricao') {
          app.itens[index].descricao = e.target.value;
        } else if (field === 'preco') {
          app.itens[index].preco = parseFloat(e.target.value) || 0;
        }
        
        renderizarItens();
        atualizarTotais();
      }
    });

    // Remover item
    document.getElementById('listaItens').addEventListener('click', (e) => {
      if (e.target.classList.contains('item-remove')) {
        const index = parseInt(e.target.dataset.index);
        app.itens.splice(index, 1);
        renderizarItens();
        atualizarTotais();
      }
    });

    // Forma de pagamento
    document.querySelectorAll('input[name="pagamento"]').forEach(radio => {
      radio.addEventListener('change', (e) => {
        alterarFormaPagamento(e.target.value);
      });
    });

    // Atualização de troco
    document.getElementById('valorRecebido').addEventListener('input', atualizarTroco);
    document.getElementById('taxaEntrega').addEventListener('input', atualizarTotais);

    // Recebimento de dados via postMessage (do content.js)
    window.addEventListener('message', (event) => {
      if (event.data.type === 'ATUALIZAR_CONTATO') {
        document.getElementById('clienteNome').value = event.data.nome || '';
        document.getElementById('clienteTelefone').value = event.data.telefone || '';
      }
    });

    // Telefone com máscara
    document.getElementById('clienteTelefone').addEventListener('input', (e) => {
      e.target.value = formatarTelefone(e.target.value);
    });

    // Botão Limpar
    document.getElementById('btnLimpar').addEventListener('click', () => {
      if (confirm('Tem certeza que deseja limpar todos os dados?')) {
        app.limpar();
      }
    });

    // Botão Enviar
    document.getElementById('btnEnviar').addEventListener('click', async () => {
      const validacao = app.validarPedido();
      
      if (!validacao.valido) {
        alert('⚠️ ' + validacao.erro);
        return;
      }
      
      const btn = document.getElementById('btnEnviar');
      btn.disabled = true;
      btn.textContent = '⏳ Enviando...';
      
      try {
        // Monta dados do pedido
        const dadosPedido = app.getFormData();
        
        // Salva no banco
        const resultado = await salvarPedidoNoBanco(dadosPedido);
        
        if (resultado.sucesso) {
          // Gera resumo formatado
          const resumo = gerarResumo();
          
          // Envia para o WhatsApp
          enviarResumoParaWhatsApp(resumo);
          
          // Limpa o formulário após sucesso
          setTimeout(() => {
            app.limpar();
            btn.disabled = false;
            btn.textContent = '✓ Enviar Pedido';
            alert('✅ Pedido enviado com sucesso!');
          }, 500);
        } else {
          alert('❌ ' + resultado.mensagem);
          btn.disabled = false;
          btn.textContent = '✓ Enviar Pedido';
        }
      } catch (error) {
        console.error('Erro ao enviar pedido:', error);
        alert('❌ Erro ao enviar pedido');
        btn.disabled = false;
        btn.textContent = '✓ Enviar Pedido';
      }
    });
  }

  // ==================== INICIALIZAÇÃO ====================

  document.addEventListener('DOMContentLoaded', () => {
    inicializarEventos();
    app.carregarDoLocalStorage();
    renderizarItens();
    atualizarTotais();
    
    console.log('✅ Painel de pedidos carregado');
  });
})();
