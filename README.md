# NEXOIA Voice Server

Servidor de voz IA para NEXOIA — Twilio ConversationRelay + OpenAI GPT-4o-mini

## Requisitos
- Node.js 18+
- Cuenta Twilio con número de voz habilitado
- API Key de OpenAI
- Firebase Admin SDK (credenciales del proyecto nexoia)

## Instalación local

```bash
cd nexoia/server
npm install
cp .env.example .env
# Edita .env con tus credenciales
node index.js
```

## Deploy en Railway (producción)

```bash
# Instala Railway CLI
npm install -g @railway/cli

# Login y deploy
railway login
cd nexoia/server
railway init
railway up

# Copia la URL pública (ej: https://nexoia-voice.up.railway.app)
# Pégala en .env como SERVER_URL
```

## Configurar Twilio

1. Compra un número en https://console.twilio.com
2. Ve a Phone Numbers → tu número → Voice Configuration
3. En "A call comes in" → Webhook → pega:
   `https://tu-servidor.railway.app/incoming-call`
4. Método: HTTP POST

## Configurar empresa en Firestore

Cada empresa debe tener en su documento de Firestore:
```json
{
  "twilioNumber": "+1XXXXXXXXXX",
  "industria": "taller",
  "nombre": "Taller El Paisa"
}
```

## Industrias disponibles
- `taller` → Agente Mecá
- `peluqueria` → Agente Bella
- `inmobiliaria` → Agente Ino
- `restaurante` → Agente Sazón
- `tienda` → Agente Tiendita
- `papeleria` → Agente Papelito
- `gimnasio` → Agente Fitbot
- `salud` → Agente Salud
- cualquier otro → Agente Nexo (genérico)

## Costo estimado
- Railway: ~$5 USD/mes (plan Hobby)
- Twilio número: ~$1 USD/mes
- Twilio minutos: ~$0.013/min entrante + $0.014/min saliente
- OpenAI GPT-4o-mini: ~$0.001 por llamada promedio
- **Total: ~$10-20 USD/mes para 1.000 minutos**
