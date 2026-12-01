/**
 * Lógica do Formulário de Pedidos v3.0
 * ====================================
 * 
 * Integração completa com:
 * - Autenticação do caixa (usuário + PIN)
 * - Cardápio em tempo real (do Supabase)
 * - Entregas em tempo real (do Supabase)
 * - Salvamento de pedidos
 */

(function() {
  'use strict';

  // Mesmas opções fixas do seletor de delivery do caixa em index.html.
  const TAXAS_CAIXA = [6, 7, 8, 9, 10];

  // ==================== ESTADO DA APLICAÇÃO ====================
  const app = {
    supabase: null,
    sessao: null,
    servicoAtivo: 'DELIVERY',
    itens: [],
    menu: [],
    menuConfig: null,
    editandoItemIndex: null,
    contatoAtual: null,
    enviando: false,
    menuRequest: null,

    // ==================== INICIALIZAÇÃO ====================
    async init() {
      console.log('🚀 Inicializando Painel de Pedidos v3.0...');
      
      this.supabase = window.SupabaseExtension.init();
      this.setupEventListeners();
      
      // Verifica se há sessão ativa
      this.sessao = this.supabase.getSessaoAtiva();
      
      if (this.sessao) {
        // Já está logado
        await this.mostrarTelaPrincipal();
      } else {
        // Exibe tela de login
        this.mostrarTelaLogin();
      }

    },

    // ==================== TELAS ====================
    mostrarTelaLogin() {
      document.getElementById('telaLogin').classList.add('ativo');
      document.getElementById('telaPrincipal').classList.remove('ativo');
      
      // Limpa inputs
      document.getElementById('loginUsuario').value = '';
      document.getElementById('loginPin').value = '';
      document.getElementById('loginErro').style.display = 'none';

      this.carregarUsuarios();

      // Focus no primeiro input
      setTimeout(() => document.getElementById('loginUsuario').focus(), 100);
    },

    async carregarUsuarios() {
      const select = document.getElementById('loginUsuario');
      const refresh = document.getElementById('btnAtualizarUsuarios');
      select.disabled = true;
      refresh.disabled = true;
      select.replaceChildren(new Option('Carregando usuários...', ''));
      try {
        const usuarios = await this.supabase.getUsuarios();
        select.replaceChildren(new Option('Selecione seu usuário', ''));
        usuarios.forEach(usuario => {
          select.add(new Option(`${usuario.name} (${usuario.role})`, String(usuario.id)));
        });
        if (usuarios.length === 0) {
          this.mostrarErroLogin('Nenhum administrador, gerente ou caixa ativo foi encontrado.');
        } else {
          select.disabled = false;
          document.getElementById('loginErro').style.display = 'none';
        }
      } catch (error) {
        console.error('❌ Erro ao carregar usuários:', error);
        select.replaceChildren(new Option('Não foi possível carregar os usuários', ''));
        this.mostrarErroLogin('Não foi possível carregar os usuários do Supabase. Verifique a conexão e as permissões e tente atualizar.');
      } finally {
        refresh.disabled = false;
      }
    },

    async mostrarTelaPrincipal() {
      document.getElementById('telaLogin').classList.remove('ativo');
      document.getElementById('telaPrincipal').classList.add('ativo');
      document.getElementById('userInfo').textContent = `👤 ${this.sessao.nome || this.sessao.usuario}`;
      this.preencherEntregas();
      this.recuperarRascunho();
      this.preencherContatoAtual();
      this.atualizarPendencia();
      const comanda = localStorage.getItem('whatsapp_comanda_v3');
      if (comanda) this.exibirComanda(comanda);
      await this.atualizarCardapio();
    },

    async atualizarCardapio() {
      if (this.menuRequest) return this.menuRequest;
      if (document.getElementById('modalItem').style.display === 'flex') {
        document.getElementById('cardapioStatus').textContent = 'Feche o item para atualizar o cardápio.';
        return false;
      }
      this.menuRequest = this.carregarCardapio();
      try {
        return await this.menuRequest;
      } finally {
        this.menuRequest = null;
      }
    },

    async carregarCardapio() {
      const botao = document.getElementById('btnAtualizarCardapio');
      const status = document.getElementById('cardapioStatus');
      botao.disabled = true;
      document.getElementById('btnAdicionarItem').disabled = true;
      status.textContent = 'Carregando cardápio...';
      try {
        const menu = await this.supabase.getMenu();
        if (!menu || !menu.cats || typeof menu.cats !== 'object'
            || !Array.isArray(menu.pt) || !Array.isArray(menu.pd)
            || !Array.isArray(menu.mf) || !Array.isArray(menu.ac)
            || Object.values(menu.cats).some(items => !Array.isArray(items))) {
          throw new Error('Cardápio ausente ou em formato inválido no Supabase.');
        }
        this.menuConfig = {
          ...menu,
          customItems: Array.isArray(menu.customItems) ? menu.customItems : [],
          promoPrices: menu.promoPrices && typeof menu.promoPrices === 'object' ? menu.promoPrices : {},
          promotionDays: Array.isArray(menu.promotionDays) ? menu.promotionDays : [3, 4]
        };
        this.menu = window.GabryelleMenu.menuItems(this.menuConfig)
          .filter(item => item.pz === undefined)
          .map(item => ({ chave: item.key, name: item.n, categoria: item.c, preco: item.p }));
        this.preencherCardapio();
        document.getElementById('btnAdicionarItem').disabled = false;
        status.textContent = 'Cardápio atualizado.';
        return true;
      } catch (error) {
        console.error('❌ Erro ao carregar cardápio:', error);
        this.menu = [];
        this.menuConfig = null;
        document.getElementById('btnAdicionarItem').disabled = true;
        status.textContent = 'Não foi possível carregar o cardápio. Verifique a conexão e clique em Atualizar cardápio.';
        return false;
      } finally {
        botao.disabled = false;
      }
    },

    // ==================== CARDÁPIO E ENTREGAS ====================
    preencherCardapio() {
      const categorias = document.getElementById('itemCategoria');
      const botoes = document.getElementById('categoriasItens');
      botoes.replaceChildren();
      categorias.replaceChildren(new Option('Todas as categorias', ''));
      categorias.add(new Option('Pizzas', 'Pizzas'));
      const nomes = [...new Set(this.menu.map(item => item.categoria))].sort((a, b) => a.localeCompare(b, 'pt-BR'))
        .filter(categoria => categoria !== 'Pizzas');
      nomes.forEach(categoria => categorias.add(new Option(categoria, categoria)));
      [['Todas', ''], ['Pizzas', 'Pizzas'], ...nomes.map(nome => [nome, nome])].forEach(([nome, valor]) => {
        const botao = document.createElement('button');
        botao.type = 'button';
        botao.value = valor;
        botao.textContent = nome;
        botao.addEventListener('click', () => {
          categorias.value = valor;
          this.filtrarCardapio();
          this.atualizarPrecoItem();
        });
        botoes.appendChild(botao);
      });
      this.filtrarCardapio();
    },

    filtrarCardapio() {
      const select = document.getElementById('itemProduto');
      const lista = document.getElementById('produtosItens');
      const categoria = document.getElementById('itemCategoria').value;
      const busca = this.normalizarBusca(document.getElementById('itemBusca').value);
      select.replaceChildren(new Option('Selecione um produto...', ''));
      lista.replaceChildren();
      document.querySelectorAll('#categoriasItens button').forEach(botao => {
        botao.setAttribute('aria-pressed', String(botao.value === categoria));
      });
      const grupos = new Map();
      const adicionar = (grupo, valor, nome, preco) => {
        if (!grupos.has(grupo)) grupos.set(grupo, []);
        grupos.get(grupo).push({ valor, nome, preco });
      };
      if ((!categoria || categoria === 'Pizzas') && (!busca || this.normalizarBusca('pizza').includes(busca))) {
        select.add(new Option('Pizza (escolher tamanho e sabores)', 'pizza'));
        adicionar('Pizzas', 'pizza', 'Montar pizza', null);
      }
      this.menu.forEach((item, index) => {
        if ((categoria && categoria !== item.categoria)
            || (busca && !this.normalizarBusca(item.name).includes(busca))) return;
        const option = document.createElement('option');
        option.value = String(index);
        option.textContent = `${item.categoria} — ${item.name} (${item.preco > 0 ? `R$ ${this.formatarMoeda(item.preco)}` : 'sem preço'})`;
        select.appendChild(option);
        adicionar(item.categoria, String(index), item.name, Number(item.preco));
      });
      grupos.forEach((produtos, nome) => {
        const titulo = document.createElement('h3');
        titulo.textContent = nome;
        lista.appendChild(titulo);
        produtos.forEach(produto => {
          const botao = document.createElement('button');
          botao.type = 'button';
          botao.value = produto.valor;
          botao.disabled = produto.preco !== null && (!Number.isFinite(produto.preco) || produto.preco <= 0);
          botao.textContent = produto.preco === null ? produto.nome
            : `${produto.nome} — ${produto.preco > 0 ? `R$ ${this.formatarMoeda(produto.preco)}` : 'sem preço'}`;
          botao.addEventListener('click', () => {
            select.value = produto.valor;
            this.marcarProdutoSelecionado();
            this.atualizarPrecoItem();
          });
          lista.appendChild(botao);
        });
      });
      if (!grupos.size) lista.textContent = 'Nenhum produto encontrado.';
      this.marcarProdutoSelecionado();
    },

    marcarProdutoSelecionado() {
      const valor = document.getElementById('itemProduto').value;
      document.querySelectorAll('#produtosItens button').forEach(botao => {
        botao.setAttribute('aria-pressed', String(botao.value === valor));
      });
    },

    normalizarBusca(texto) {
      return String(texto).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
    },

    preencherEntregas() {
      const select = document.getElementById('taxaEntregaSelect');
      select.replaceChildren(new Option('Selecione uma taxa...', ''));
      TAXAS_CAIXA.forEach(taxa => select.add(new Option(`R$ ${this.formatarMoeda(taxa)}`, String(taxa))));
    },

    // ==================== EVENTOS ====================
    setupEventListeners() {
      // ===== LOGIN =====
      document.getElementById('btnLogin').addEventListener('click', () => this.fazerLogin());
      document.getElementById('btnLogout').addEventListener('click', () => this.logout());
      document.getElementById('btnAtualizarCardapio').addEventListener('click', () => this.atualizarCardapio());
      document.getElementById('btnAtualizarUsuarios').addEventListener('click', () => this.carregarUsuarios());
      document.getElementById('btnUsarContato').addEventListener('click', () => this.preencherContatoAtual(true));
      document.getElementById('atalhoEndereco').addEventListener('click', () => {
        document.getElementById('detalhesEndereco').open = true;
      });
      document.getElementById('loginUsuario').addEventListener('change', () => {
        document.getElementById('loginPin').value = '';
        document.getElementById('loginPin').focus();
      });
      document.getElementById('loginPin').addEventListener('input', (e) => {
        e.target.value = e.target.value.replace(/\D/g, '').slice(0, 8);
      });

      // Enter no PIN dispara login
      document.getElementById('loginPin').addEventListener('keypress', (e) => {
        if (e.key === 'Enter') this.fazerLogin();
      });

      // ===== TIPO DE SERVIÇO =====
      document.querySelectorAll('.service-btn').forEach(btn => {
        btn.addEventListener('click', (e) => this.mudarServico(e.target.dataset.service));
      });

      // ===== TELEFONE COM MÁSCARA =====
      document.getElementById('clienteTelefone').addEventListener('input', (e) => {
        e.target.value = this.aplicarMascaraTelefone(e.target.value);
      });

      // ===== PAGAMENTO =====
      document.querySelectorAll('input[name="pagamento"]').forEach(radio => {
        radio.addEventListener('change', () => this.atualizarSecaoTroco());
      });

      document.getElementById('valorRecebido').addEventListener('input', () => this.calcularTroco());

      // ===== TAXA DE ENTREGA =====
      document.getElementById('taxaEntregaSelect').addEventListener('change', () => this.calcularTotais());

      // ===== ITENS =====
      document.getElementById('btnAdicionarItem').addEventListener('click', () => this.abrirModalItem());
      document.getElementById('btnFecharModal').addEventListener('click', () => this.fecharModalItem());
      document.getElementById('btnCancelarItem').addEventListener('click', () => this.fecharModalItem());
      document.getElementById('btnConfirmarItem').addEventListener('click', () => this.confirmarAdicionarItem());
      ['itemCategoria', 'itemBusca'].forEach(id => {
        document.getElementById(id).addEventListener(id === 'itemBusca' ? 'input' : 'change', () => {
          this.filtrarCardapio();
          this.atualizarPrecoItem();
        });
      });
      document.getElementById('pizzaBusca').addEventListener('input', () => {
        const busca = this.normalizarBusca(document.getElementById('pizzaBusca').value);
        document.querySelectorAll('#pizzaSabores label').forEach(label => {
          label.hidden = !this.normalizarBusca(label.textContent).includes(busca);
        });
      });
      document.getElementById('itemProduto').addEventListener('change', () => this.atualizarPrecoItem());
      document.getElementById('pizzaTamanho').addEventListener('change', () => this.atualizarPrecoItem());
      document.getElementById('pizzaSabores').addEventListener('change', (event) => {
        const limite = Number(this.menuConfig.mf[document.getElementById('pizzaTamanho').value]);
        if (event.target.checked && this.opcoesMarcadas('pizzaSabores').length > limite) {
          event.target.checked = false;
          alert(`Este tamanho permite até ${limite} sabores.`);
        }
        this.atualizarPrecoItem();
      });
      document.getElementById('pizzaAcrescimos').addEventListener('change', () => this.atualizarPrecoItem());

      // Enter no modal dispara confirmar
      document.getElementById('itemPreco').addEventListener('keypress', (e) => {
        if (e.key === 'Enter') this.confirmarAdicionarItem();
      });

      // ===== AÇÕES =====
      document.getElementById('btnLimpar').addEventListener('click', () => this.limpar());
      document.getElementById('btnEnviar').addEventListener('click', () => this.enviarPedido());
      document.getElementById('btnDescartarPendencia').addEventListener('click', () => {
        if (this.enviando) return;
        if (confirm('Confira primeiro no caixa se o pedido já foi lançado. Descartar a pendência pode causar pedido duplicado. Confirma?')) {
          localStorage.removeItem('whatsapp_pedido_pendente_v3');
          this.atualizarPendencia();
        }
      });
      document.getElementById('btnCopiarComanda').addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(document.getElementById('comandaTexto').value);
          document.getElementById('pedidoStatus').textContent = 'Comanda copiada. Confira a conversa antes de enviar.';
        } catch (error) {
          console.error('Erro ao copiar comanda:', error);
          document.getElementById('pedidoStatus').textContent = 'Não foi possível copiar. Selecione o texto da comanda e copie manualmente.';
        }
      });
      window.addEventListener('message', event => {
        if (event.source !== window.parent || event.origin !== 'https://web.whatsapp.com') return;
        if (event.data?.type === 'ATUALIZAR_CONTATO') {
          const { nome, telefone, confiavel } = event.data;
          if (typeof nome !== 'string' || typeof telefone !== 'string') return;
          this.contatoAtual = { nome, telefone, confiavel: confiavel === true };
          this.preencherContatoAtual();
          document.getElementById('contatoStatus').textContent = nome
            ? `Conversa: ${nome}. ${telefone
              ? (confiavel ? 'Confira os dados antes de lançar.' : 'Confira os dados; o envio automático depende de confirmar a conversa.')
              : 'Abra os dados do contato para obter o telefone ou preencha manualmente.'}`
            : 'Abra uma conversa para identificar o contato.';
        } else if (event.data?.type === 'RESULTADO_COMANDA' && event.data.id === this.ultimaComandaId) {
          document.getElementById('pedidoStatus').textContent = event.data.mensagem;
        }
      });

      // Auto-save em localStorage
      setInterval(() => {
        if (this.sessao && document.getElementById('telaPrincipal').classList.contains('ativo')) this.salvarRascunho();
      }, 5000);
      const atualizarSeVisivel = () => {
        if (this.sessao && !this.enviando && !document.hidden
            && document.getElementById('telaPrincipal').classList.contains('ativo')
            && document.getElementById('modalItem').style.display !== 'flex') {
          void this.atualizarCardapio();
        }
      };
      setInterval(atualizarSeVisivel, 5000);
      window.addEventListener('focus', atualizarSeVisivel);
      document.addEventListener('visibilitychange', atualizarSeVisivel);
    },

    // ==================== AUTENTICAÇÃO ====================
    preencherContatoAtual(substituir = false) {
      const contato = this.contatoAtual;
      if (!contato?.nome) {
        if (substituir) document.getElementById('contatoStatus').textContent = 'Abra uma conversa individual para usar os dados do contato.';
        return;
      }
      const campoNome = document.getElementById('clienteNome');
      const campoTelefone = document.getElementById('clienteTelefone');
      const nome = /^[+\d\s().-]+$/.test(contato.nome) ? '' : contato.nome;
      const telefone = contato.telefone ? this.aplicarMascaraTelefone(contato.telefone) : '';
      if (substituir && ((campoNome.value && campoNome.value !== nome)
          || (campoTelefone.value && campoTelefone.value !== telefone))
          && !confirm('Substituir os dados do cliente pelos da conversa atual?')) return;
      if (substituir || !campoNome.value) campoNome.value = nome;
      if (substituir || !campoTelefone.value) campoTelefone.value = telefone;
      if (substituir && !telefone) {
        document.getElementById('contatoStatus').textContent = 'Telefone não visível. Abra os dados do contato ou preencha manualmente.';
      }
    },

    async fazerLogin() {
      const usuario = document.getElementById('loginUsuario').value.trim();
      const pin = document.getElementById('loginPin').value.trim();

      if (!usuario) {
        this.mostrarErroLogin('❌ Selecione um usuário');
        return;
      }

      if (!pin) {
        this.mostrarErroLogin('❌ Digite o PIN');
        return;
      }

      const btnLogin = document.getElementById('btnLogin');
      try {
        btnLogin.disabled = true;
        btnLogin.textContent = '⏳ Autenticando...';

        const sessao = await this.supabase.autenticarCaixa(usuario, pin);

        if (!sessao) {
          this.mostrarErroLogin('❌ Usuário ou PIN inválidos. Verifique e tente novamente.');
          // Limpa o PIN por segurança
          document.getElementById('loginPin').value = '';
          setTimeout(() => document.getElementById('loginPin').focus(), 100);
          return;
        }

        // Login bem-sucedido
        this.sessao = sessao;
        console.log('✅ Login bem-sucedido:', sessao.nome);
        await this.mostrarTelaPrincipal();
      } catch (error) {
        console.error('❌ Erro no login:', error);
        this.mostrarErroLogin('❌ Erro ao conectar com o sistema. Tente novamente.');
      } finally {
        document.getElementById('loginPin').value = '';
        btnLogin.disabled = false;
        btnLogin.textContent = '🔓 Fazer Login';
      }
    },

    logout() {
      if (confirm('Tem certeza que deseja fazer logout?')) {
        this.supabase.logout();
        this.sessao = null;
        this.itens = [];
        this.mostrarTelaLogin();
      }
    },

    // ==================== TIPO DE SERVIÇO ====================
    mudarServico(servico) {
      this.servicoAtivo = servico;
      
      // Atualiza botões
      document.querySelectorAll('.service-btn').forEach(btn => {
        btn.classList.remove('active');
      });
      document.querySelector(`[data-service="${servico}"]`).classList.add('active');

      // Mostra/esconde seção de endereço
      const secaoEndereco = document.getElementById('secaoEndereco');
      const rowTaxaEntrega = document.getElementById('rowTaxaEntrega');
      
      if (servico === 'DELIVERY') {
        secaoEndereco.style.display = 'block';
        rowTaxaEntrega.style.display = 'flex';
      } else {
        secaoEndereco.style.display = 'none';
        rowTaxaEntrega.style.display = 'none';
      }
      document.getElementById('atalhoEndereco').hidden = servico !== 'DELIVERY';

      this.calcularTotais();
    },

    // ==================== ITENS DO PEDIDO ====================
    opcoesMarcadas(id) {
      return [...document.querySelectorAll(`#${id} input:checked`)].map(input => input.value);
    },

    montarOpcoesPizza() {
      const { SIZES } = window.GabryelleMenu;
      const { PZ, DOCE } = window.GabryelleMenu.pizzaFlavors(this.menuConfig);
      const tamanho = document.getElementById('pizzaTamanho');
      tamanho.replaceChildren(new Option('Selecione o tamanho...', ''));
      SIZES.forEach((nome, index) => tamanho.add(new Option(nome, String(index))));
      const sabores = document.getElementById('pizzaSabores');
      const acrescimos = document.getElementById('pizzaAcrescimos');
      sabores.replaceChildren();
      acrescimos.replaceChildren();
      const adicionar = (container, valor, texto) => {
        const label = document.createElement('label');
        const input = document.createElement('input');
        input.type = 'checkbox';
        input.value = valor;
        label.append(input, document.createTextNode(texto));
        container.appendChild(label);
      };
      PZ.forEach(([nome]) => adicionar(sabores, `s:${nome}`, `${nome} (salgada)`));
      DOCE.forEach(([nome]) => adicionar(sabores, `d:${nome}`, `${nome} (doce)`));
      this.menuConfig.ac.forEach(([nome, preco], index) => {
        adicionar(acrescimos, String(index), `${nome} (+ R$ ${this.formatarMoeda(preco)})`);
      });
    },

    atualizarPrecoItem() {
      const valor = document.getElementById('itemProduto').value;
      const isPizza = valor === 'pizza';
      document.getElementById('opcoesPizza').style.display = isPizza ? 'block' : 'none';
      const campo = document.getElementById('itemPreco');
      campo.value = '';
      if (!valor || !this.menuConfig) return;
      if (!isPizza) {
        const produto = this.menu[Number(valor)];
        if (produto && Number.isFinite(Number(produto.preco)) && Number(produto.preco) > 0) {
          campo.value = Number(produto.preco).toFixed(2);
        }
        return;
      }

      const tamanho = document.getElementById('pizzaTamanho').value;
      const sabores = this.opcoesMarcadas('pizzaSabores');
      if (tamanho === '') {
        document.getElementById('pizzaLimite').textContent = '';
        return;
      }
      const limite = Number(this.menuConfig.mf[Number(tamanho)]);
      document.getElementById('pizzaLimite').textContent = `(até ${limite} sabores)`;
      if (!Number.isInteger(limite) || limite < 1 || !sabores.length || sabores.length > limite) return;
      const salgada = sabores.some(sabor => sabor.startsWith('s:'));
      const doce = sabores.some(sabor => sabor.startsWith('d:'));
      const precoSalgada = Number(this.menuConfig.pt[Number(tamanho)]);
      const precoDoce = Number(this.menuConfig.pd[Number(tamanho)]);
      if ((salgada && (!Number.isFinite(precoSalgada) || precoSalgada <= 0))
          || (doce && (!Number.isFinite(precoDoce) || precoDoce <= 0))) return;
      const promocao = window.GabryelleMenu.promotionPrice;
      const precos = [];
      if (salgada) precos.push(promocao(this.menuConfig, `pizza:pt:${tamanho}`, precoSalgada));
      if (doce) precos.push(promocao(this.menuConfig, `pizza:pd:${tamanho}`, precoDoce));
      const extras = this.opcoesMarcadas('pizzaAcrescimos')
        .map(index => Number(this.menuConfig.ac[Number(index)]?.[1]));
      if (extras.some(preco => !Number.isFinite(preco) || preco < 0)) return;
      campo.value = (Math.max(...precos) + extras.reduce((total, preco) => total + preco, 0)).toFixed(2);
    },

    abrirModalItem(indexEdicao = null) {
      if (this.menuRequest) {
        alert('Aguarde a atualização do cardápio antes de editar um item.');
        return;
      }
      if (!this.menuConfig) {
        alert('Atualize o cardápio antes de adicionar itens.');
        return;
      }
      this.editandoItemIndex = indexEdicao;
      const modal = document.getElementById('modalItem');
      this.montarOpcoesPizza();
      document.getElementById('pizzaBusca').value = '';
      document.getElementById('itemBusca').value = '';
      document.getElementById('itemCategoria').value = '';
      this.filtrarCardapio();
      document.getElementById('modalItem').querySelector('.modal-header h2').textContent =
        indexEdicao === null ? 'Adicionar Item' : 'Editar Item';
      document.getElementById('itemProduto').value = '';
      document.getElementById('itemQuantidade').value = '1';
      document.getElementById('itemDescricao').value = '';
      if (indexEdicao !== null) {
        const item = this.itens[indexEdicao];
        const indice = this.menu.findIndex(produto => produto.chave === item.chave && produto.name === item.nome);
        if (!item.pizza && indice < 0) {
          alert('Este item não está mais disponível no cardápio. Remova-o e adicione outro.');
          this.editandoItemIndex = null;
          return;
        }
        document.getElementById('itemProduto').value = item.pizza ? 'pizza' : String(indice);
        document.getElementById('itemQuantidade').value = item.quantidade;
        document.getElementById('itemDescricao').value = item.descricao || '';
        if (item.pizza) {
          document.getElementById('pizzaTamanho').value = item.pizza.tamanho;
          document.querySelectorAll('#pizzaSabores input').forEach(input => {
            input.checked = item.pizza.sabores.includes(input.value);
          });
          document.querySelectorAll('#pizzaAcrescimos input').forEach(input => {
            input.checked = item.pizza.acrescimos.includes(this.menuConfig.ac[Number(input.value)][0]);
          });
          if (this.opcoesMarcadas('pizzaSabores').length !== item.pizza.sabores.length
              || this.opcoesMarcadas('pizzaAcrescimos').length !== item.pizza.acrescimos.length) {
            alert('Sabores ou acréscimos do item não estão mais no cardápio. Confira a seleção antes de salvar.');
          }
        }
      }
      this.atualizarPrecoItem();
      this.marcarProdutoSelecionado();
      modal.style.display = 'flex';
      setTimeout(() => document.getElementById('itemBusca').focus(), 100);
    },

    fecharModalItem() {
      document.getElementById('modalItem').style.display = 'none';
      this.editandoItemIndex = null;
    },

    confirmarAdicionarItem() {
      const produtoIndex = document.getElementById('itemProduto').value;
      const quantidade = Number(document.getElementById('itemQuantidade').value);
      const descricao = document.getElementById('itemDescricao').value.trim();
      this.atualizarPrecoItem();
      const precoCampo = document.getElementById('itemPreco').value;
      const preco = Number(precoCampo);

      if (!produtoIndex) {
        alert('Selecione um produto');
        return;
      }

      if (!Number.isSafeInteger(quantidade) || quantidade < 1) {
        alert('A quantidade deve ser um número inteiro maior que zero');
        return;
      }

      if (precoCampo === '' || !Number.isFinite(preco) || preco <= 0) {
        alert('Produto sem preço ou pizza incompleta. Confira o tamanho, sabores e preços no caixa.');
        return;
      }

      const pizza = produtoIndex === 'pizza' ? {
        tamanho: document.getElementById('pizzaTamanho').value,
        sabores: this.opcoesMarcadas('pizzaSabores'),
        acrescimos: this.opcoesMarcadas('pizzaAcrescimos').map(index => this.menuConfig.ac[Number(index)][0])
      } : null;
      const produto = pizza ? null : this.menu[Number(produtoIndex)];
      if (!pizza && !produto) {
        alert('Produto não encontrado. Atualize o cardápio.');
        return;
      }
      const item = {
        chave: produto?.chave,
        nome: pizza ? `Pizza ${window.GabryelleMenu.SIZES[Number(pizza.tamanho)]}` : produto.name,
        categoria: pizza
          ? (pizza.sabores.every(sabor => sabor.startsWith('d:')) ? 'Pizzas Doces' : 'Pizzas')
          : produto.categoria,
        quantidade,
        descricao,
        preco,
        subtotal: Math.round(preco * quantidade * 100) / 100,
        ...(pizza ? { pizza } : {})
      };

      if (this.editandoItemIndex !== null) {
        // Atualiza item existente
        this.itens[this.editandoItemIndex] = item;
      } else {
        // Adiciona novo item
        this.itens.push(item);
      }

      this.renderizarItens();
      this.calcularTotais();
      this.fecharModalItem();
    },

    renderizarItens() {
      const lista = document.getElementById('listaItens');
      lista.replaceChildren();

      this.itens.forEach((item, index) => {
        const div = document.createElement('div');
        div.className = 'item-card';
        const titulo = document.createElement('strong');
        titulo.textContent = `${item.quantidade}x ${item.nome}`;
        const detalhes = document.createElement('small');
        detalhes.textContent = this.descricaoItem(item);
        const preco = document.createElement('div');
        preco.textContent = `R$ ${this.formatarMoeda(item.subtotal)}`;
        const acoes = document.createElement('div');
        acoes.className = 'item-actions';
        const editar = document.createElement('button');
        editar.type = 'button';
        editar.className = 'item-btn';
        editar.textContent = '✏️';
        editar.setAttribute('aria-label', 'Editar item');
        editar.addEventListener('click', () => this.abrirModalItem(index));
        const remover = document.createElement('button');
        remover.type = 'button';
        remover.className = 'item-btn';
        remover.textContent = '🗑️';
        remover.setAttribute('aria-label', 'Remover item');
        remover.addEventListener('click', () => this.removerItem(index));
        acoes.append(editar, remover);
        div.append(titulo, detalhes, preco, acoes);
        lista.appendChild(div);
      });
    },

    descricaoItem(item) {
      const partes = [];
      if (item.pizza) {
        partes.push(item.pizza.sabores.map(sabor => sabor.slice(2)).join(', '));
        if (item.pizza.acrescimos.length) partes.push(`Acréscimos: ${item.pizza.acrescimos.join(', ')}`);
      }
      if (item.descricao) partes.push(item.descricao);
      return partes.join(' · ');
    },

    removerItem(index) {
      if (confirm('Remover este item?')) {
        this.itens.splice(index, 1);
        this.renderizarItens();
        this.calcularTotais();
      }
    },

    // ==================== CÁLCULOS ====================
    calcularTotais() {
      const subtotal = Math.round(this.itens.reduce((acc, item) => acc + item.subtotal, 0) * 100) / 100;
      
      const taxa = this.getTaxa();

      const total = Math.round((subtotal + taxa) * 100) / 100;

      document.getElementById('subtotalValue').textContent = `R$ ${this.formatarMoeda(subtotal)}`;
      document.getElementById('taxaEntregaValue').textContent = `R$ ${this.formatarMoeda(taxa)}`;
      document.getElementById('totalValue').textContent = `R$ ${this.formatarMoeda(total)}`;

      this.calcularTroco();
    },

    calcularTroco() {
      const pagamento = document.querySelector('input[name="pagamento"]:checked').value;
      if (pagamento !== 'DINHEIRO') return;

      const total = this.getTotal();
      const valorRecebido = parseFloat(document.getElementById('valorRecebido').value) || 0;
      const troco = valorRecebido - total;

      const infoTroco = document.getElementById('infoTroco');
      if (valorRecebido > 0) {
        if (troco >= 0) {
          infoTroco.textContent = `💰 Troco: R$ ${this.formatarMoeda(troco)}`;
          infoTroco.style.color = '#10b981';
        } else {
          infoTroco.textContent = `❌ Faltam: R$ ${this.formatarMoeda(Math.abs(troco))}`;
          infoTroco.style.color = '#ef4444';
        }
      } else {
        infoTroco.textContent = '';
      }
    },

    atualizarSecaoTroco() {
      const pagamento = document.querySelector('input[name="pagamento"]:checked').value;
      const secaoTroco = document.getElementById('secaoTroco');
      
      if (pagamento === 'DINHEIRO') {
        secaoTroco.style.display = 'block';
      } else {
        secaoTroco.style.display = 'none';
      }
    },

    // ==================== DADOS DO FORMULÁRIO ====================
    getFormData() {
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
          taxa: this.getTaxa()
        } : null,
        itens: this.itens,
        pagamento: {
          metodo: document.querySelector('input[name="pagamento"]:checked').value,
          valor_recebido: document.querySelector('input[name="pagamento"]:checked').value === 'DINHEIRO' && document.getElementById('valorRecebido').value ?
            parseFloat(document.getElementById('valorRecebido').value) : null
        },
        observacoes: document.getElementById('observacoes').value.trim(),
        total: this.getTotal()
      };
    },

    validarPedido() {
      if (!this.menuConfig) {
        return { valido: false, erro: 'Atualize o cardápio antes de enviar o pedido.' };
      }
      const data = this.getFormData();
      
      if (!data.cliente.nome) {
        return { valido: false, erro: 'Nome do cliente é obrigatório' };
      }
      if (![10, 11].includes(data.cliente.telefone.replace(/\D/g, '').length)) {
        return { valido: false, erro: 'Informe um telefone com DDD' };
      }
      
      if (data.tipo === 'DELIVERY') {
        if (!data.endereco.rua) {
          return { valido: false, erro: 'Rua é obrigatória para Delivery', campo: 'enderecoRua' };
        }
        if (!data.endereco.numero) {
          return { valido: false, erro: 'Número é obrigatório para Delivery', campo: 'enderecoNumero' };
        }
        if (!data.endereco.bairro) {
          return { valido: false, erro: 'Bairro é obrigatório para Delivery', campo: 'enderecoBairro' };
        }
        if (!TAXAS_CAIXA.includes(data.endereco.taxa)) {
          return { valido: false, erro: 'Selecione uma taxa de entrega', campo: 'taxaEntregaSelect' };
        }
      }
      
      if (data.itens.length === 0) {
        return { valido: false, erro: 'Adicione pelo menos um item ao pedido' };
      }
      if (data.pagamento.valor_recebido !== null && data.pagamento.valor_recebido <= data.total) {
        return { valido: false, erro: 'O valor para troco deve ser maior que o total.' };
      }
      
      return { valido: true };
    },

    validarItensCardapio() {
      const menu = this.menuConfig;
      const { SIZES, pizzaFlavors, promotionPrice } = window.GabryelleMenu;
      const sabores = pizzaFlavors(menu);
      return this.itens.every(item => {
        let preco;
        if (!item.pizza) {
          const produto = this.menu.find(p => p.chave === item.chave && p.name === item.nome && p.categoria === item.categoria);
          preco = produto && Number(produto.preco);
        } else {
          const pizza = item.pizza;
          const tamanho = Number(pizza.tamanho);
          const limite = Number(menu.mf[tamanho]);
          if (!Number.isInteger(tamanho) || tamanho < 0 || tamanho >= SIZES.length
              || !Number.isInteger(limite) || limite < 1
              || !Array.isArray(pizza.sabores) || !pizza.sabores.length
              || pizza.sabores.length > limite
              || !Array.isArray(pizza.acrescimos)) return false;
          const disponiveis = new Set([
            ...sabores.PZ.map(([nome]) => `s:${nome}`),
            ...sabores.DOCE.map(([nome]) => `d:${nome}`)
          ]);
          if (pizza.sabores.some(sabor => !disponiveis.has(sabor))) return false;
          const precos = [];
          for (const [prefixo, tipo] of [['s:', 'pt'], ['d:', 'pd']]) {
            if (pizza.sabores.some(sabor => sabor.startsWith(prefixo))) {
              const regular = Number(menu[tipo][tamanho]);
              if (!Number.isFinite(regular) || regular <= 0) return false;
              precos.push(promotionPrice(menu, `pizza:${tipo}:${tamanho}`, regular));
            }
          }
          const extras = pizza.acrescimos.map(nome => menu.ac.find(extra => extra[0] === nome));
          if (!precos.length || extras.some(extra => !extra || !Number.isFinite(Number(extra[1])) || Number(extra[1]) < 0)) return false;
          preco = Math.max(...precos) + extras.reduce((total, extra) => total + Number(extra[1]), 0);
        }
        return Number.isFinite(preco) && preco > 0
          && Math.round(preco * 100) === Math.round(Number(item.preco) * 100);
      });
    },

    // ==================== SALVAMENTO E ENVIO ====================
    async enviarPedido() {
      if (this.enviando) return;
      const botao = document.getElementById('btnEnviar');
      const sessao = this.supabase.getSessaoAtiva();
      if (!sessao || !this.sessao || String(sessao.id) !== String(this.sessao.id)) {
        return this.mostrarErro('Sessão do caixa expirada ou alterada. Entre novamente.');
      }
      const status = document.getElementById('pedidoStatus');
      this.enviando = true;
      botao.disabled = true;
      let nova = false;
      try {
        let pendente = JSON.parse(localStorage.getItem('whatsapp_pedido_pendente_v3') || 'null');
        if (!pendente) {
          if (!await this.atualizarCardapio()) return this.mostrarErro('Não foi possível atualizar o cardápio. Tente novamente.');
          const validacao = this.validarPedido();
          if (!validacao.valido) {
            if (validacao.campo) {
              document.getElementById('detalhesEndereco').open = true;
              document.getElementById(validacao.campo).focus();
            }
            return this.mostrarErro(validacao.erro);
          }
          if (!this.validarItensCardapio()) {
            return this.mostrarErro('O cardápio mudou. Revise ou remova os itens indisponíveis ou com preço alterado antes de enviar.');
          }
          pendente = {
            id: crypto.randomUUID(),
            funcionario: String(sessao.id),
            pedido: JSON.parse(JSON.stringify(this.getFormData())),
            contato: this.contatoAtual ? { ...this.contatoAtual } : null
          };
          localStorage.setItem('whatsapp_pedido_pendente_v3', JSON.stringify(pendente));
          nova = true;
        } else if (String(sessao.id) !== pendente.funcionario) {
          throw new Error('Entre com o mesmo funcionário para resolver o pedido pendente.');
        }
        status.textContent = 'Confirmando lançamento no caixa...';
        const resultado = await this.supabase.salvarPedido(pendente.pedido, pendente.id, pendente.funcionario);
        if (!resultado || !Number.isSafeInteger(resultado.id) || resultado.whatsappRequestId !== pendente.id) {
          throw new Error('Resposta do caixa inválida; o resultado do lançamento é desconhecido.');
        }
        document.getElementById('impressaoStatus').textContent = '';
        Promise.resolve().then(() => this.supabase.avisarPedidoConfirmado()).catch(error => {
          console.error('Não foi possível enviar o aviso imediato de impressão:', error);
          document.getElementById('impressaoStatus').textContent =
            'Pedido confirmado, mas o aviso imediato de impressão falhou. Confira a impressão no caixa.';
        });
        const resumo = this.formatarResumo(pendente.pedido, resultado);
        localStorage.setItem('whatsapp_comanda_v3', resumo);
        this.exibirComanda(resumo);
        const formularioIgual = JSON.stringify(this.getFormData()) === JSON.stringify(pendente.pedido);
        if (formularioIgual) this.limpar();
        if (!this.salvarRascunho()) throw new Error('Não foi possível atualizar o rascunho local.');
        localStorage.removeItem('whatsapp_pedido_pendente_v3');
        this.atualizarPendencia();
        this.enviarResumoWhatsApp(resumo, pendente);
      } catch (error) {
        console.error('❌ Erro ao lançar pedido:', error);
        if (error.code === 'SESSION_EXPIRED') {
          if (nova) localStorage.removeItem('whatsapp_pedido_pendente_v3');
          status.textContent = 'Sessão do caixa expirada ou alterada. Entre novamente para continuar.';
        } else if (nova && error.status >= 400 && error.status < 500 && error.status !== 408 && error.status !== 429) {
          localStorage.removeItem('whatsapp_pedido_pendente_v3');
          status.textContent = error.status === 404
            ? 'Função de pedidos não encontrada no Supabase. Aplique o script SQL da extensão.'
            : `Pedido recusado pelo servidor (${error.status}). Confira os dados ou entre novamente.`;
        } else {
          status.textContent = `Não foi possível confirmar o lançamento: ${error.message}. Confira o caixa e tente novamente para evitar duplicação.`;
        }
        this.atualizarPendencia(false);
      } finally {
        this.enviando = false;
        botao.disabled = false;
      }
    },

    formatarResumo(pedidoData, resultado) {
      const moeda = valor => `R$ ${this.formatarMoeda(valor)}`;
      const data = Number.isFinite(resultado.at) ? new Date(resultado.at) : null;
      const subtotal = Number.isFinite(resultado.sub) ? resultado.sub
        : pedidoData.itens.reduce((total, item) => total + item.quantidade * item.preco, 0);
      const total = Number.isFinite(resultado.total) ? resultado.total : pedidoData.total;
      let resumo = `#️⃣  Pedido Nº ${resultado.id}\n`;
      if (data && Number.isFinite(data.getTime())) {
        resumo += `feito em ${data.toLocaleDateString('pt-BR')} ${data.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}\n`;
      }
      resumo += `\n👤  ${pedidoData.cliente.nome}\n📞  ${pedidoData.cliente.telefone}\n`;
      if (pedidoData.tipo === 'DELIVERY') {
        resumo += '\n🛵  Endereço de entrega\n';
        resumo += `${pedidoData.endereco.rua}, ${pedidoData.endereco.numero}`;
        if (pedidoData.endereco.complemento) {
          resumo += `\nComplemento: ${pedidoData.endereco.complemento}`;
        }
        resumo += `\n${pedidoData.endereco.bairro}`;
        if (pedidoData.endereco.ponto_referencia) {
          resumo += `\nPonto de referência: ${pedidoData.endereco.ponto_referencia}`;
        }
      } else {
        resumo += '\n🏪  Retirada no local';
      }
      resumo += '\n\n------ ITENS DO PEDIDO ------\n';
      pedidoData.itens.forEach(item => {
        resumo += `\n${item.quantidade} x ${item.nome}\n`;
        if (item.pizza) {
          item.pizza.sabores.forEach(sabor => { resumo += `- ${sabor.slice(2)}\n`; });
          item.pizza.acrescimos.forEach(extra => { resumo += `- Acréscimo: ${extra}\n`; });
        }
        if (item.descricao) resumo += `- ${item.descricao}\n`;
        resumo += `${item.quantidade} x ${moeda(item.preco)} = ${moeda(item.quantidade * item.preco)}\n`;
      });
      resumo += `\n-----------------------------\n\nSubtotal: ${moeda(subtotal)}\n`;
      if (pedidoData.tipo === 'DELIVERY') {
        resumo += `Taxa de entrega: ${moeda(Number.isFinite(resultado.taxa) ? resultado.taxa : pedidoData.endereco.taxa)}\n`;
      }
      resumo += `\nValor final: ${moeda(total)}\n\n💲  Forma de pagamento\n\n`;
      const formas = { DINHEIRO: 'Dinheiro', PIX: 'PIX', CARTAO: 'Cartão' };
      resumo += `${formas[pedidoData.pagamento.metodo] || pedidoData.pagamento.metodo}: ${moeda(total)}`;
      if (Number.isFinite(pedidoData.pagamento.valor_recebido)) {
        resumo += `\nReceber: ${moeda(pedidoData.pagamento.valor_recebido)}`;
        resumo += `\nTroco: ${moeda(pedidoData.pagamento.valor_recebido - total)}`;
      }
      if (pedidoData.observacoes) {
        resumo += `\n\nObservações: ${pedidoData.observacoes}`;
      }
      return resumo;
    },

    exibirComanda(resumo) {
      document.getElementById('comandaTexto').value = resumo;
      document.getElementById('secaoComanda').hidden = false;
    },

    atualizarPendencia(atualizarStatus = true) {
      const pendente = localStorage.getItem('whatsapp_pedido_pendente_v3');
      document.getElementById('btnDescartarPendencia').hidden = !pendente;
      if (atualizarStatus) document.getElementById('pedidoStatus').textContent = pendente
        ? 'Há um lançamento pendente. Tentar novamente enviará o pedido original, mesmo que o formulário tenha sido alterado.'
        : '';
    },

    enviarResumoWhatsApp(resumo, pendente) {
      const contato = pendente.contato;
      const telefone = pendente.pedido.cliente.telefone.replace(/\D/g, '');
      const status = document.getElementById('pedidoStatus');
      if (window.parent === window || !contato?.confiavel || contato.telefone !== telefone) {
        status.textContent = 'Pedido lançado. Não foi possível confirmar o destinatário: copie a comanda e envie manualmente.';
        return;
      }
      this.ultimaComandaId = pendente.id;
      status.textContent = 'Pedido lançado. Preparando comanda no WhatsApp...';
      window.parent.postMessage({ type: 'ENVIAR_RESUMO_PEDIDO', id: pendente.id, texto: resumo, contato }, 'https://web.whatsapp.com');
      setTimeout(() => {
        if (status.textContent === 'Pedido lançado. Preparando comanda no WhatsApp...') {
          status.textContent = 'Pedido lançado, mas o envio da comanda não foi confirmado. Confira a conversa antes de copiar ou reenviar.';
        }
      }, 3000);
    },

    salvarRascunho() {
      try {
        const data = this.getFormData();
        localStorage.setItem('pedido_rascunho_v3', JSON.stringify(data));
        localStorage.setItem('itens_rascunho_v3', JSON.stringify(this.itens));
        return true;
      } catch (error) {
        console.warn('⚠️ Erro ao salvar rascunho:', error);
        return false;
      }
    },

    recuperarRascunho() {
      try {
        const rascunho = localStorage.getItem('pedido_rascunho_v3');
        const itensRascunho = localStorage.getItem('itens_rascunho_v3');
        let servico = 'DELIVERY';
        document.getElementById('taxaEntregaSelect').value = '7';
        if (rascunho) {
          const data = JSON.parse(rascunho);
          servico = data.tipo === 'RETIRADA' ? 'RETIRADA' : 'DELIVERY';
          document.getElementById('clienteNome').value = data.cliente.nome || '';
          document.getElementById('clienteTelefone').value = data.cliente.telefone || '';
          
          if (data.tipo === 'DELIVERY') {
            document.getElementById('enderecoRua').value = data.endereco?.rua || '';
            document.getElementById('enderecoNumero').value = data.endereco?.numero || '';
            document.getElementById('enderecoComplemento').value = data.endereco?.complemento || '';
            document.getElementById('enderecoBairro').value = data.endereco?.bairro || '';
            document.getElementById('enderecoPonto').value = data.endereco?.ponto_referencia || '';
            if (TAXAS_CAIXA.includes(Number(data.endereco?.taxa))) {
              document.getElementById('taxaEntregaSelect').value = String(data.endereco.taxa);
            }
          }
          
          document.getElementById('observacoes').value = data.observacoes || '';
          const pagamento = ['DINHEIRO', 'PIX', 'CARTAO'].includes(data.pagamento?.metodo) ? data.pagamento.metodo : 'DINHEIRO';
          document.querySelector(`input[name="pagamento"][value="${pagamento}"]`).checked = true;
          document.getElementById('valorRecebido').value = data.pagamento?.valor_recebido ?? '';
        }
        
        if (itensRascunho) {
          this.itens = JSON.parse(itensRascunho);
          this.renderizarItens();
        }

        this.mudarServico(servico);
        this.atualizarSecaoTroco();
      } catch (error) {
        console.warn('⚠️ Erro ao carregar rascunho:', error);
      }
    },

    limpar() {
      this.itens = [];
      document.getElementById('clienteNome').value = '';
      document.getElementById('clienteTelefone').value = '';
      document.getElementById('enderecoRua').value = '';
      document.getElementById('enderecoNumero').value = '';
      document.getElementById('enderecoComplemento').value = '';
      document.getElementById('enderecoBairro').value = '';
      document.getElementById('enderecoPonto').value = '';
      document.getElementById('taxaEntregaSelect').value = '7';
      document.getElementById('observacoes').value = '';
      document.getElementById('valorRecebido').value = '';
      document.querySelector('input[name="pagamento"][value="DINHEIRO"]').checked = true;
      
      this.renderizarItens();
      this.calcularTotais();
      this.atualizarSecaoTroco();
      this.preencherContatoAtual();
    },

    // ==================== UTILIDADES ====================
    formatarMoeda(valor) {
      return Number(valor).toLocaleString('pt-BR', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
      });
    },

    aplicarMascaraTelefone(valor) {
      let nums = valor.replace(/\D/g, '').slice(0, 11);
      
      if (nums.length <= 2) return `(${nums}`;
      if (nums.length <= 7) return `(${nums.slice(0, 2)}) ${nums.slice(2)}`;
      const split = nums.length === 10 ? 6 : 7;
      return `(${nums.slice(0, 2)}) ${nums.slice(2, split)}-${nums.slice(split)}`;
    },

    getTotal() {
      const subtotal = this.itens.reduce((acc, item) => acc + item.subtotal, 0);
      return Math.round((subtotal + this.getTaxa()) * 100) / 100;
    },

    getTaxa() {
      if (this.servicoAtivo !== 'DELIVERY') return 0;
      const value = Number(document.getElementById('taxaEntregaSelect').value);
      return TAXAS_CAIXA.includes(value) ? value : 0;
    },

    mostrarErroLogin(msg) {
      const erro = document.getElementById('loginErro');
      erro.textContent = msg;
      erro.style.display = 'block';
    },

    mostrarErro(msg) {
      alert(`❌ ${msg}`);
    }
  };

  // ==================== INICIALIZA QUANDO O DOM ESTIVER PRONTO ====================
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => app.init());
  } else {
    app.init();
  }

  // Exporta globalmente
  window.app = app;

})();
