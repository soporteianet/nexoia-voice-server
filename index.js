// server/index.js
// Servidor principal NEXOIA Voice — Twilio ConversationRelay + OpenAI GPT-4o-mini
// Deploy en Railway / Render — NO en Vercel (necesita WebSockets persistentes)

require('dotenv').config();
const express = require('express');
const expressWs = require('express-ws');
const { guardarLlamada, guardarLead, getEmpresaPorNumero, incrementarContadorLlamadas } = require('./firebaseAdmin');
const { getAgente } = require('./industryPrompts');

const app = express();
expressWs(app);
app.use(express.urlencoded({ extended: false }));
app.use(express.json());

const PORT = process.env.PORT || 8080;
const SERVER_URL = process.env.SERVER_URL || `http://localhost:${PORT}`;

// Sesiones activas de llamadas
const sesiones = new Map();

// ─── HEALTH CHECK ─────────────────────────────────────────────
app.get('/', (req, res) => {
  res.json({
    status: 'ok',
    servicio: 'NEXOIA Voice Server',
    sesiones: sesiones.size,
    hora: new Date().toISOString(),
  });
});

// ─── WEBHOOK: LLAMADA ENTRANTE ─────────────────────────────────
app.post('/incoming-call', async (req, res) => {
  const callSid = req.body.CallSid;
  const from = req.body.From || 'desconocido';
  const to = req.body.To; // número Twilio de la empresa

  console.log(`\n[VOZ] Llamada entrante: ${from} → ${to} | SID: ${callSid}`);

  // Buscar empresa por número Twilio
  let empresa = null;
  let industria = 'generico';
  let empresaId = 'demo';

  try {
    empresa = await getEmpresaPorNumero(to);
    if (empresa) {
      industria = empresa.industria || 'generico';
      empresaId = empresa.id;
      await incrementarContadorLlamadas(empresaId);
    }
  } catch (e) {
    console.error('[VOZ] Error buscando empresa:', e.message);
  }

  const agente = getAgente(industria);

  // Guardar sesión
  sesiones.set(callSid, {
    callSid,
    from,
    to,
    empresaId,
    industria,
    agente: agente.nombre,
    transcripcion: [],
    inicio: Date.now(),
  });

  // TwiML con ConversationRelay
  const wsUrl = `${SERVER_URL.replace('https://', 'wss://').replace('http://', 'ws://')}/voice-ws/${callSid}`;

  const twiml = `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Connect>
    <ConversationRelay
      url="${wsUrl}"
      welcomeGreeting="${agente.intro}"
      language="es-CO"
      voice="Google.es-US-Neural2-A"
      interruptByDtmf="false"
      dtmfDetection="false"
    />
  </Connect>
</Response>`;

  console.log(`[VOZ] Agente: ${agente.nombre} | Industria: ${industria} | Empresa: ${empresaId}`);
  res.type('text/xml').send(twiml);
});

// ─── WEBSOCKET: CONVERSACIÓN EN TIEMPO REAL ────────────────────
app.ws('/voice-ws/:callSid', async (ws, req) => {
  const callSid = req.params.callSid;
  const sesion = sesiones.get(callSid) || { callSid, transcripcion: [], empresaId: 'demo', industria: 'generico', agente: 'Nexo' };

  console.log(`[WS] Conectado: ${callSid}`);

  const agente = getAgente(sesion.industria);
  const historial = []; // historial de mensajes para OpenAI

  // Conexión con OpenAI
  const { default: OpenAI } = await import('openai').catch(() => ({ default: null }));

  let openai = null;
  if (OpenAI && process.env.OPENAI_API_KEY) {
    openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
  }

  ws.on('message', async (data) => {
    let msg;
    try { msg = JSON.parse(data); } catch { return; }

    // ConversationRelay envía eventos: prompt, interrupt, dtmf, info
    if (msg.type === 'prompt') {
      const textoUsuario = msg.voicePrompt || '';
      if (!textoUsuario.trim()) return;

      console.log(`[VOZ][${callSid}] Cliente: ${textoUsuario}`);
      sesion.transcripcion.push({ rol: 'cliente', texto: textoUsuario, ts: Date.now() });

      // Agregar al historial OpenAI
      historial.push({ role: 'user', content: textoUsuario });

      let respuesta = 'Un momento por favor...';

      if (openai) {
        try {
          const completion = await openai.chat.completions.create({
            model: 'gpt-4o-mini',
            max_tokens: 150,
            temperature: 0.7,
            messages: [
              { role: 'system', content: agente.prompt },
              ...historial.slice(-10), // últimos 10 turnos
            ],
          });
          respuesta = completion.choices[0]?.message?.content || respuesta;
          historial.push({ role: 'assistant', content: respuesta });
        } catch (e) {
          console.error('[OpenAI] Error:', e.message);
          respuesta = 'Disculpe, tuve un problema técnico. ¿Me repite por favor?';
        }
      } else {
        // Modo demo sin OpenAI
        respuesta = `Entendido. ${textoUsuario.includes('cita') || textoUsuario.includes('turno') ? 'Con gusto le agendo. ¿Qué día le queda bien?' : 'Claro, le ayudo con eso. ¿Me puede dar más detalles?'}`;
      }

      console.log(`[VOZ][${callSid}] Agente: ${respuesta}`);
      sesion.transcripcion.push({ rol: 'agente', texto: respuesta, ts: Date.now() });

      // Enviar respuesta de vuelta a ConversationRelay
      if (ws.readyState === 1) {
        ws.send(JSON.stringify({ type: 'text', token: respuesta, last: true }));
      }

      // Detectar leads en la transcripción
      detectarYGuardarLead(textoUsuario, respuesta, sesion);
    }

    if (msg.type === 'info') {
      console.log(`[WS] Info: ${JSON.stringify(msg)}`);
    }
  });

  ws.on('close', async () => {
    console.log(`[WS] Desconectado: ${callSid}`);
    const duracion = Math.round((Date.now() - (sesion.inicio || Date.now())) / 1000);

    await guardarLlamada({
      empresaId: sesion.empresaId,
      callSid,
      from: sesion.from || 'desconocido',
      agente: sesion.agente,
      industria: sesion.industria,
      duracion,
      transcripcion: sesion.transcripcion,
      estado: 'completada',
    });

    sesiones.delete(callSid);
  });

  ws.on('error', (e) => console.error(`[WS] Error ${callSid}:`, e.message));
});

// ─── API: LLAMADA SALIENTE ─────────────────────────────────────
app.post('/api/llamar', async (req, res) => {
  const { telefono, empresaId, industria, mensaje } = req.body;
  if (!telefono) return res.status(400).json({ error: 'Teléfono requerido' });

  try {
    const twilio = require('twilio')(process.env.TWILIO_ACCOUNT_SID, process.env.TWILIO_AUTH_TOKEN);
    const call = await twilio.calls.create({
      to: telefono,
      from: process.env.TWILIO_PHONE_NUMBER,
      url: `${SERVER_URL}/outbound-twiml?empresaId=${empresaId}&industria=${industria || 'generico'}&mensaje=${encodeURIComponent(mensaje || '')}`,
    });
    res.json({ success: true, callSid: call.sid });
  } catch (e) {
    console.error('[Twilio] Error llamada saliente:', e.message);
    res.status(500).json({ error: e.message });
  }
});

// TwiML para llamadas salientes
app.get('/outbound-twiml', (req, res) => {
  const { industria, mensaje } = req.query;
  const agente = getAgente(industria || 'generico');
  const saludo = mensaje || agente.intro;

  const twiml = `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Say language="es-CO" voice="Google.es-US-Neural2-A">${saludo}</Say>
  <Pause length="1"/>
  <Say language="es-CO" voice="Google.es-US-Neural2-A">Si desea continuar con la atención, le transferimos con un agente. Que esté muy bien.</Say>
</Response>`;
  res.type('text/xml').send(twiml);
});

// ─── DETECCIÓN DE LEADS ────────────────────────────────────────
function detectarYGuardarLead(textoCliente, textoAgente, sesion) {
  // Detecta si se mencionó nombre o teléfono para guardar lead
  const tieneNombre = /me llamo|soy|mi nombre es/i.test(textoCliente);
  const tieneTelefono = /\d{7,10}/.test(textoCliente);
  const tieneServicio = /cita|reserva|turno|compra|pedido|servicio/i.test(textoCliente);

  if (tieneNombre || tieneTelefono || tieneServicio) {
    guardarLead({
      empresaId: sesion.empresaId,
      nombre: extraerNombre(textoCliente) || 'Cliente de llamada',
      telefono: sesion.from,
      servicio: extraerServicio(textoCliente),
      notas: `Cliente: "${textoCliente}" | Agente: "${textoAgente}"`,
      agente: sesion.agente,
    }).catch(() => {});
  }
}

function extraerNombre(texto) {
  const match = texto.match(/(?:me llamo|soy|mi nombre es)\s+([A-ZÁ-Ú][a-záéíóú]+(?:\s+[A-ZÁ-Ú][a-záéíóú]+)?)/i);
  return match ? match[1] : null;
}

function extraerServicio(texto) {
  const servicios = ['cita', 'reserva', 'mantenimiento', 'corte', 'tinte', 'arriendo', 'compra', 'domicilio', 'pedido'];
  for (const s of servicios) {
    if (texto.toLowerCase().includes(s)) return s;
  }
  return 'consulta general';
}

// ─── INICIO ────────────────────────────────────────────────────
app.listen(PORT, () => {
  console.log(`\n🎙️  NEXOIA Voice Server corriendo en puerto ${PORT}`);
  console.log(`📞  Webhook Twilio: ${SERVER_URL}/incoming-call`);
  console.log(`🔗  WebSocket:     ${SERVER_URL}/voice-ws/:callSid`);
  console.log(`✅  OpenAI:        ${process.env.OPENAI_API_KEY ? 'configurado' : '⚠️  NO configurado (modo demo)'}`);
});
