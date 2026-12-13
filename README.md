# FamlyChat

Aplicativo de mensagens em tempo real multiplataforma (**Web**, **PWA** e **Android via Capacitor 9.2**), construído com Firebase (Auth, Firestore, Cloud Messaging, Hosting no plano **Spark**), Cloudinary para mídias e atualizações **OTA 100% gratuitas** auto-hospedadas no próprio Firebase Hosting.

## Visão Geral da Arquitetura

| Camada | Tecnologia / Serviço | Responsabilidade | 
| ----- | ----- | ----- | 
| **Frontend Web & PWA** | HTML5, CSS3, JavaScript (ES6+) | Interface responsiva, tema claro/escuro, Service Worker (*Network-First*), `manifest.json` e Web Push | 
| **Backend & Banco** | Firebase Auth + Cloud Firestore (Plano Spark) | Autenticação por e-mail/senha, mensagens em tempo real, presença, grupos e regras de acesso (`firestore.rules`) | 
| **Mídias e Arquivos** | Cloudinary + `worker.js` | Upload de imagens, áudios e documentos (`uploadPreset: famly_chat`) com validação de erro e legenda separada do nome do arquivo | 
| **Notificações Push** | `notification-server/` (Node.js + `firebase-admin`) + FCM | Servidor dedicado compatível com plano Spark (sem Cloud Functions) enviando push data-only para Web (com botão **Abrir chat**) e canal nativo `high_messages` para Android | 
| **App Nativo Android** | Capacitor 9.2 + `@capgo/capacitor-updater` | Empacotamento APK/AAB, hardware Back button, download direto sem navegador, ícones adaptativos, ícone monocromático de notificação e OTA | 

## Estrutura do Projeto

```
famly_prod/
├── index.html                   # Tela de login, cadastro e recuperação de senha
├── chat.html                    # Interface principal do chat, grupos, busca, mídia e configurações
├── style.css                    # Tema claro/escuro, layout responsivo e safe-areas Android
├── app.js                       # Lógica principal (Auth, Firestore, presença, mensagens, downloads, Back button)
├── firebase-config.js           # Configuração centralizada Firebase, Cloudinary e chave VAPID
├── firebase-messaging-sw.js     # Service Worker (cache Network-First + Web Push com ação "Abrir chat")
├── worker.js                    # Upload assíncrono para Cloudinary com validação HTTP/JSON
├── capacitor-setup.js           # Ponte nativa Capacitor (câmera, haptics, canal e listeners de push)
├── live-update.js               # Cliente OTA self-hosted (@capgo/capacitor-updater)
├── capacitor.config.json        # Configuração Capacitor (appId: com.famly.app, CapacitorUpdater manual)
├── manifest.json                # Manifesto PWA
├── icon.png & icons/            # Ícone base e ícones PWA (48px a 512px)
├── assets/                      # Ícones adaptativos (1024x1024) e splash (2732x2732) para @capacitor/assets
├── android-res/                 # Ícone monocromático de notificação (ic_stat_famly.png) por densidade
├── notification-server/         # Servidor Node.js 24/7 para envio de notificações push no plano Spark
├── scripts/
│   ├── build-www.mjs            # Gera a pasta estática www/
│   └── build-ota.mjs            # Empacota www/ em ZIP com SHA-256 e gera www/ota/version.json
├── firebase.json                # Regras de Hosting, headers no-cache + CORS para /ota/** e Firestore
├── firestore.rules              # Regras de segurança do Firestore
└── firestore.indexes.json       # Configuração de índices

```

## Funcionalidades Principais

* **Mensagens em Tempo Real:** ordenação cronológica estrita (`clientTs` + `serverTimestamp`), substituição otimista no envio (`clientMsgId`) sem pulos de tela, paginação ao rolar para cima, separadores de data, resposta citada, edição, exclusão e busca interna na conversa.

* **Contatos Unilaterais:** adicionar um contato pelo e-mail já libera a conversa e torna o remetente visível e adicionável em grupos para o destinatário.

* **Grupos:** criação, edição de nome e foto por administradores, gerenciamento de membros e indicador de quem está digitando.

* **Mídias e Documentos:** envio de fotos, áudios gravados e documentos com legenda preservada em campo separado (`description`), galeria de mídias por conversa e download direto no Android (tenta `Download/` e faz fallback seguro para a raiz de `Documentos/`).

* **Barra Lateral Inteligente:** contador de mensagens não lidas, horário da última mensagem, prévia de texto/mídia e ordenação automática priorizando conversas com mensagens novas.

* **Limpar Conversa Compartilhado:** limpeza sincronizada para todos os participantes da conversa em tempo real (`clearedAt`).

* **Presença Confiável (Web + Android):** heartbeat periódico + `fetch(..., { keepalive: true })` na API REST do Firestore ao minimizar/fechar o app Android e revalidação automática de status na interface.

* **Notificações Consistentes:** 1 token por `deviceId` (`deviceTokens`), sem notificações internas duplicadas quando o usuário já está dentro do app, e botão **Abrir chat** na Web.

## Pré-requisitos

* **Node.js 20+** (recomendado Node.js 22/24)

* **Firebase CLI** (`npm install -g firebase-tools`) autenticado no projeto `famly-8f61d`

* **Java JDK 17+** e **Android Studio** (SDK 37 / Build-Tools) para compilar o APK/AAB

## Configuração Inicial e Deploy Web

### 1. Instalar dependências e validar sintaxe

```
npm install
npm run lint:syntax

```

### 2. Gerar build e publicar no Firebase Hosting

```
npm run build
firebase deploy --only hosting

```

Para publicar também as regras do Firestore:

```
firebase deploy --only firestore

```

*(Se o Firebase CLI perguntar sobre remover field overrides antigos, responda `N`.)*

## Servidor de Notificações (`notification-server/`) — Plano Spark

Como o plano gratuito (**Spark**) do Firebase não inclui Cloud Functions com acesso de rede externo, o envio de push é feito pelo servidor Node.js em `notification-server/`:

```
cd notification-server
npm install

```

1. Gere uma chave privada de conta de serviço no **Console do Firebase > Configurações do Projeto > Contas de serviço** e salve como `notification-server/serviceAccountKey.json` (ou configure via variável de ambiente conforme o provedor de hospedagem).

2. Inicie em produção (PM2, Render, Railway, Fly.io ou VPS):

   ```
   npm start
   
   ```

## Build do App Android (APK / AAB) com Capacitor 9.2

### 1. Instalar Capacitor e plugins nativos

```
npm install @capacitor/core @capacitor/app @capacitor/camera @capacitor/haptics @capacitor/keyboard @capacitor/push-notifications @capacitor/splash-screen @capacitor/status-bar @capacitor/filesystem @capgo/capacitor-updater@latest
npm install -D @capacitor/cli @capacitor/assets
npm install @capacitor/android

```

### 2. Criar plataforma Android e configurar Firebase

```
npm run build
npx cap add android

```

* Baixe o `google-services.json` do app Android `com.famly.app` no Console do Firebase e coloque em `android/app/google-services.json`.

* Adicione as impressões digitais **SHA-1** e **SHA-256** do seu keystore (debug/release) no Firebase (`./gradlew signingReport` dentro de `android/`).

### 3. Aplicar ícones do App, Splash Screen e Ícone de Notificação

```
npx @capacitor/assets generate --android

```

* Copie as pastas `drawable-*` de `android-res/` para `android/app/src/main/res/`.

* Em `android/app/src/main/AndroidManifest.xml`, adicione as permissões necessárias (`INTERNET`, `POST_NOTIFICATIONS`, `CAMERA`, `RECORD_AUDIO`, `MODIFY_AUDIO_SETTINGS`, `READ_MEDIA_IMAGES`) e registre o ícone padrão de notificação dentro de `<application>`:

```
<meta-data
    android:name="com.google.firebase.messaging.default_notification_icon"
    android:resource="@drawable/ic_stat_famly" />
<meta-data
    android:name="com.google.firebase.messaging.default_notification_color"
    android:resource="@color/colorAccent" />

```

### 4. Sincronizar e compilar o APK

```

npx cap sync android
npx cap open android

```

No Android Studio, gere o APK pelo menu **Build > Build APK(s)** (testes) ou **Build > Generate Signed Bundle / APK** (release/Play Store).

## Fluxo de Atualizações OTA Gratuitas (Dia a Dia)

O projeto usa o `@capgo/capacitor-updater` em modo manual (`autoUpdate: false`), baixando pacotes diretamente do Firebase Hosting (`https://famly-8f61d.web.app/ota/version.json`) com verificação de integridade **SHA-256** e cabeçalhos `no-cache` + CORS configurados no `firebase.json`.

Sempre que alterar arquivos web (`app.js`, `chat.html`, `style.css`, etc.), **não é preciso gerar outro APK** — basta rodar:

```
npm run lint:syntax
npm run build:ota
firebase deploy --only hosting

```

O app verifica atualizações automaticamente ao iniciar (após 3 segundos), a cada 1 hora, ao voltar para o primeiro plano ou manualmente em **Configurações > Verificar atualizações**.

> **Nota:** Gere um novo APK via `npx cap sync android` apenas quando adicionar ou atualizar **plugins nativos**, permissões no `AndroidManifest.xml`, ícones nativos ou configurações do `capacitor.config.json`.