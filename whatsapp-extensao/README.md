# Painel de pedidos para WhatsApp Web

Extensão Chrome/Edge (Manifest V3) para lançar pedidos de delivery e retirada
no mesmo estado compartilhado do caixa.

## Preparação

1. Faça backup do banco. Confirme se `supabase/mesa-pedidos-transacionais.sql`
   já foi aplicado e se todos os caixas usam a versão compatível com a revisão
   de `app_state`. Esse script de mesas faz migração de dados e exige a parada
   dos dispositivos conforme as instruções no início dele; não o execute
   novamente sem avaliar seu ambiente.
2. No SQL Editor do projeto Supabase correto, execute integralmente
   `supabase/whatsapp-pedidos-transacionais.sql`. A função de pedidos precisa
   do gatilho de revisão instalado pelo script anterior. Sem a função, o
   lançamento apresentará erro 404. Os scripts precisam ser testados em um
   ambiente de homologação antes de produção.
3. Confira a URL e a chave pública do projeto em `supabase-config.js`. A tabela
   `usuarios` deve permitir ao painel ler os usuários ativos e seus PINs,
   conforme o caixa atual, e o estado deve estar acessível.
4. Em `chrome://extensions` ou `edge://extensions`, ative o modo de
   desenvolvedor, selecione **Carregar sem compactação** e escolha a pasta
   `whatsapp-extensao`. Depois de atualizar os arquivos, recarregue a extensão
   e o WhatsApp Web.

Se aparecer **Função de pedidos não encontrada**, confira se o SQL Editor está
aberto no mesmo projeto configurado na extensão. Antes de executar o script,
confirme se a migração de mesas já foi instalada e faça backup. Não execute
novamente o script de mesas sem avaliar as instruções de migração. Depois de
aplicar o script da extensão integralmente, verifique no SQL Editor:

```sql
select to_regprocedure('public.submit_whatsapp_order(uuid,text,text,jsonb)');
```

O resultado não deve ser `null`. Se a função existir e o erro persistir,
confira as permissões e solicite a atualização do cache da API com
`NOTIFY pgrst, 'reload schema';`, depois tente novamente.

## Como usar

- Entre com um usuário ativo `ADMIN`, `GERENTE` ou `CAIXA` e seu PIN. Não é
  necessário digitá-lo novamente a cada pedido. O PIN fica somente na memória
  do painel para validação no servidor; ao recarregar ou fechar o painel,
  entrar novamente é necessário. A sessão também expira após oito horas.
- Os atalhos no topo levam ao endereço, itens e finalização. O endereço fica
  recolhido até ser aberto; para delivery, todos os campos obrigatórios
  continuam sendo validados. Ao adicionar um item, escolha uma categoria ou
  pesquise e clique no produto. Pizzas continuam permitindo escolher tamanho,
  sabores e acréscimos.
- O cardápio vem de `app_state.data.menu`, incluindo promoções, sabores,
  tamanhos e acréscimos. O painel visível consulta o banco a cada cinco
  segundos e ao retornar o foco, sem interromper a edição de um item. Use
  **Atualizar cardápio** para recarregar manualmente. Antes de um novo pedido,
  o painel consulta novamente e exige a revisão de produtos removidos ou com
  preços alterados; não altera o preço do rascunho automaticamente.
  `menu-compartilhado.js` é uma cópia
  empacotada da biblioteca do caixa e deve ser atualizada junto dela.
- Sabores cadastrados em **Cardápio / Preços** no caixa ficam disponíveis
  após sincronizar o cardápio na extensão e no painel do garçom. Eles seguem os preços por tamanho
  da pizza salgada ou doce. Os cardápios públicos independentes ainda não
  recebem esses sabores automaticamente.
- As taxas de R$ 6 a R$ 10 são as opções fixas do seletor de delivery do caixa,
  não uma lista por bairro cadastrada no Supabase.
- O nome e o telefone são preenchidos quando estiverem visíveis e os campos
  estiverem vazios. Sempre confira os dados; ao trocar de conversa, campos
  preenchidos não são substituídos automaticamente. **Usar dados da conversa**
  permite substituí-los após confirmação. Para um contato salvo pelo nome, abra
  os dados individuais no WhatsApp para procurar o número. Caso ele não seja
  identificado de forma inequívoca, preencha o telefone manualmente.
- Após a confirmação do pedido pelo banco, a extensão envia um aviso sem dados
  do cliente para antecipar a sincronização do agente de impressão. O caixa
  responsável deve estar aberto, conectado ao Supabase e à impressora. Se o
  aviso falhar, confira a impressão no caixa; não lance o pedido novamente.
  A sincronização periódica continua como alternativa. A velocidade depende
  da rede, do Supabase, do agente e da impressora; não há garantia de atraso
  zero nem de impressão quando o agente está indisponível. Mantenha apenas um
  agente de impressão ativo e habilite a impressão automática para pedidos do
  caixa; não há coordenação entre vários agentes para evitar duplicações.
- Depois da confirmação do banco, a extensão tenta enviar a comanda à conversa.
  A comanda inclui número e data do pedido confirmado, cliente, itens,
  valores, pagamento e, quando informados, endereço, troco e observações.
  A data só aparece quando fornecida pelo banco.
  O envio automático só é tentado quando o número aparece no título ou subtítulo
  da conversa, os dados individuais do contato estão abertos e reconhecidos,
  existe apenas um número, ele corresponde ao telefone do pedido e a conversa
  permanece verificável. Conversas identificadas como grupos e contatos
  ambíguos não são enviados automaticamente.
  O painel não
  substitui texto já presente na caixa. Em outros casos, copie e envie
  manualmente. Confira a conversa e a entrega da mensagem; um clique em enviar
  não confirma a entrega. Os seletores do WhatsApp podem mudar.
- O botão no meio da lateral recolhe o painel sem descartar o rascunho e permite
  abri-lo novamente. Rascunho, comanda e
  tentativa pendente ficam no armazenamento local do navegador, não o PIN.

## Resultado desconhecido e duplicação

Se a conexão falhar durante o lançamento, confira se o pedido apareceu no
caixa. Ao tentar novamente com o mesmo funcionário e PIN, a extensão reenvia o
pedido original com o mesmo identificador, mesmo que o formulário tenha sido
alterado. A função retorna o lançamento anterior se ele já tiver sido gravado.
Não limpe os dados do navegador enquanto houver uma pendência.

O botão **Descartar pendência após conferir o caixa** só deve ser usado depois
de verificar o caixa: descartá-la sem conferir pode gerar pedido duplicado.
Uma comanda guardada pode ser copiada novamente após recarregar, mas não será
reenviada automaticamente.

## Limitações de segurança

O login atual, como o do caixa, lê e compara PINs no navegador. A função também
confere funcionário e PIN no servidor, mas a chave pública e a permissão de
leitura dos PINs não oferecem autenticação segura: a função aceita preços
enviados pelo cliente e não substitui autenticação, autorização ou validação de
preços no servidor. Não use esta integração como controle de acesso de
produção sem corrigir essas limitações e revisar as políticas do Supabase.
