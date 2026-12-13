# Servidor de Notificações (Plano Spark / Gratuito)

Este micro-serviço em Node.js escuta novas mensagens nos documentos `chats` e `groups` do Firestore usando o **Firebase Admin SDK** e dispara notificações push (FCM) para todos os dispositivos Web e Android/iOS dos destinatários.

## 1. Gerar a chave de conta de serviço no Firebase
1. Abra o [Console do Firebase](https://console.firebase.google.com/) no projeto `famly-8f61d`.
2. Vá em **Configurações do projeto** (ícone de engrenagem) > **Contas de serviço**.
3. Clique em **Gerar nova chave privada** e baixe o arquivo `.json`.

## 2. Rodar localmente para testar
1. Renomeie o arquivo baixado para `serviceAccountKey.json` e coloque dentro de `notification-server/`.
2. Instale e inicie:
   ```bash
   cd notification-server
   npm install
   npm start
   ```

## 3. Deixar rodando 24h de graça (Render / Railway / Fly.io)
1. Suba a pasta `notification-server` (sem o `serviceAccountKey.json`, por segurança!).
2. Crie um **Web Service** gratuito (ex: Render.com) apontando para `notification-server`:
   - **Build Command:** `npm install`
   - **Start Command:** `npm start`
   - **Health Check Path:** `/health`
3. Nas variáveis de ambiente do serviço, crie `FIREBASE_SERVICE_ACCOUNT_JSON` colando o conteúdo completo do arquivo `.json` baixado no passo 1.
