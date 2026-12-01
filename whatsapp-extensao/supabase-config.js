/**
 * Configuração do Supabase para a Extensão WhatsApp
 * ======================================================
 * Responsável por conectar à API do Supabase e recuperar:
 * - Cardápio (menu)
 * - Entregas (delivery)
 * - Autenticação do caixa
 */

(function() {
  'use strict';

  // Configuração do Supabase (mesma do seu sistema)
  const SUPABASE_CONFIG = {
    url: 'https://ciousuoedyezkltyfvqb.supabase.co',
    anonKey: 'sb_publishable_hts4YS3W97DfKWQQSq3XAw_zdgtNteA',
    stateId: 'gp_state'
  };
  let credencialCaixa = null;

  /**
   * Classe para gerenciar conexão com Supabase
   */
  class SupabaseClient {
    constructor(url, anonKey) {
      this.url = url;
      this.anonKey = anonKey;
      this.authToken = null;
    }

    /**
     * Faz uma requisição genérica para a API do Supabase
     */
    async request(method, endpoint, body = null) {
      try {
        const options = {
          method,
          headers: {
            'Content-Type': 'application/json',
            'apikey': this.anonKey,
            'Authorization': `Bearer ${this.anonKey}`
          }
        };

        if (body) {
          options.body = JSON.stringify(body);
        }

        const response = await fetch(`${this.url}/rest/v1${endpoint}`, options);
        
        if (!response.ok) {
          const error = new Error(`API Error: ${response.status} ${response.statusText}`);
          error.status = response.status;
          throw error;
        }

        return await response.json();
      } catch (error) {
        console.error('❌ Erro na requisição Supabase:', error);
        throw error;
      }
    }

    /**
     * Recupera os dados de app_state (cardápio, entregas, etc)
     */
    async getAppState() {
      const result = await this.request(
        'GET',
        `/app_state?id=eq.${SUPABASE_CONFIG.stateId}&select=data`
      );
      if (!Array.isArray(result) || !result[0]?.data) {
        throw new Error('Estado do sistema não encontrado no Supabase.');
      }
      return result[0].data;
    }

    async getMenu() {
      const params = new URLSearchParams({ id: `eq.${SUPABASE_CONFIG.stateId}`, select: 'menu:data->menu' });
      const result = await this.request('GET', `/app_state?${params}`);
      if (!Array.isArray(result) || !result[0]?.menu) {
        throw new Error('Cardápio não encontrado no Supabase.');
      }
      return result[0].menu;
    }

    async getUsuarios() {
      const params = new URLSearchParams({
        select: 'id,name,role',
        active: 'eq.true',
        role: 'in.(ADMIN,GERENTE,CAIXA)',
        order: 'name.asc'
      });
      const usuarios = await this.request('GET', `/usuarios?${params}`);
      if (!Array.isArray(usuarios)) throw new Error('Resposta inválida ao carregar usuários.');
      return usuarios;
    }

    async autenticarCaixa(id, pin) {
      const params = new URLSearchParams({
        select: 'id,name,role,pin',
        id: `eq.${id}`,
        active: 'eq.true',
        role: 'in.(ADMIN,GERENTE,CAIXA)'
      });
      const usuarios = await this.request('GET', `/usuarios?${params}`);
      if (!Array.isArray(usuarios)) throw new Error('Resposta inválida ao autenticar usuário.');
      const usuario = usuarios[0];
      if (!usuario || usuario.pin == null || String(usuario.pin) !== pin) return null;

      const sessao = {
        versao: 2,
        id: usuario.id,
        usuario: usuario.name,
        nome: usuario.name,
        perfil: usuario.role,
        timestamp: Date.now(),
        expiraEm: Date.now() + (8 * 60 * 60 * 1000)
      };
      localStorage.setItem('caixa_sessao', JSON.stringify(sessao));
      credencialCaixa = { id: String(usuario.id), pin };
      return sessao;
    }

    /**
     * Verifica se há uma sessão ativa
     */
    getSessaoAtiva() {
      try {
        const sessao = localStorage.getItem('caixa_sessao');
        if (!sessao) {
          credencialCaixa = null;
          return null;
        }

        const parsed = JSON.parse(sessao);
        
        // Verifica se expirou
        if (parsed.versao !== 2 || !parsed.id || !['ADMIN', 'GERENTE', 'CAIXA'].includes(parsed.perfil)
            || !Number.isFinite(parsed.expiraEm) || Date.now() >= parsed.expiraEm) {
          localStorage.removeItem('caixa_sessao');
          credencialCaixa = null;
          return null;
        }

        if (!credencialCaixa || credencialCaixa.id !== String(parsed.id)) {
          credencialCaixa = null;
          return null;
        }
        return parsed;
      } catch (error) {
        credencialCaixa = null;
        console.error('❌ Erro ao verificar sessão:', error);
        return null;
      }
    }

    /**
     * Encerra a sessão
     */
    logout() {
      credencialCaixa = null;
      localStorage.removeItem('caixa_sessao');
    }

    async salvarPedido(pedidoData, requestId, employeeId) {
      const sessao = this.getSessaoAtiva();
      if (!sessao || String(sessao.id) !== String(employeeId)) {
        const error = new Error('Sessão do caixa expirada ou alterada. Entre novamente.');
        error.code = 'SESSION_EXPIRED';
        throw error;
      }
      return this.request('POST', '/rpc/submit_whatsapp_order', {
        p_request_id: requestId,
        p_employee_id: String(sessao.id),
        p_pin: credencialCaixa.pin,
        p_order: pedidoData
      });
    }

    async avisarPedidoConfirmado() {
      const response = await fetch(`${this.url}/realtime/v1/api/broadcast`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'apikey': this.anonKey,
          'Authorization': `Bearer ${this.anonKey}`
        },
        body: JSON.stringify({
          messages: [{ topic: 'print-agent-presence', event: 'table-order-committed', payload: {} }]
        })
      });
      if (!response.ok) throw new Error(`Realtime: ${response.status} ${response.statusText}`);
    }
  }

  // Exporta a classe e instância padrão
  window.SupabaseExtension = {
    config: SUPABASE_CONFIG,
    client: new SupabaseClient(SUPABASE_CONFIG.url, SUPABASE_CONFIG.anonKey),
    
    /**
     * Inicializa e retorna o cliente
     */
    init: function() {
      return this.client;
    }
  };

  console.log('✅ Supabase Extension carregado');

})();
