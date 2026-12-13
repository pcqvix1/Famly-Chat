# FamlyChat — Versão de Produção

Projeto corrigido e preparado para produção (Web, PWA e Capacitor Android/iOS).

## Principais correções aplicadas

1. **Segurança (XSS e Firestore)**
   - Sanitização com `escapeHtml()` e `sanitizeUrl()` em todas as renderizações de mensagens, nomes, respostas, anexos e grupos.
   - Adicionado `firestore.rules` com isolamento por participante de chat, membro de grupo e dono do perfil.
   - `allowMixedContent` alterado para `false` no `capacitor.config.json`.

2. **Sincronização em Tempo Real e Listeners**
   - `onSnapshot` de mensagens agora trata `added`, `modified` (edições e confirmações de leitura) e `removed` (exclusões) em tempo real.
   - Removidos listeners duplicados de tema, logout, presença e troca de conversa (sem vazamento de memória nem ações disparando em dobro).
   - Paginação infinita ao rolar para cima preserva a posição do scroll e trata corretamente chats vazios.

3. **Funcionalidades Completadas**
   - **Grupos**: IDs únicos via `.add()`, gerenciamento de membros (adicionar/remover para admins), alteração da foto do grupo e sincronização automática do cabeçalho.
   - **Conversas**: Separadores de data ("Hoje", "Ontem"), indicador de "digitando..." em tempo real, confirmação de leitura (`bi-check2-all`), busca de mensagens com barra dedicada, silenciar notificações, limpar conversa e gerenciar contatos bloqueados.
   - **Perfil e Auth**: Recuperação de senha na tela de login, normalização de email em minúsculas, edição de nome, recado/status e senha com tratamento de erro.
   - **Uploads e PWA**: Validação real de erro HTTP/Cloudinary no `worker.js`, retry funcional em falhas de envio, `manifest.json` completo com ícones PNG gerados e Service Worker com estratégia *Network-First* para o app shell.

## Como publicar em produção

### 1. Validar sintaxe e gerar build (`www/`)
```bash
npm run lint:syntax
npm run build
```

### 2. Deploy na Web (Firebase Hosting + Firestore Rules)
```bash
firebase deploy
```

### 3. Build Nativo (Capacitor Android/iOS)
```bash
npm install @capacitor/core @capacitor/cli @capacitor/android
npm run cap:sync
npx cap open android
```
