// server/firebaseAdmin.js
// Conexión Firebase Admin para guardar llamadas y leads desde el servidor de voz

const admin = require('firebase-admin');

if (!admin.apps.length) {
  admin.initializeApp({
    credential: admin.credential.cert({
      projectId: process.env.FIREBASE_PROJECT_ID,
      clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
      privateKey: process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n'),
    }),
  });
}

const db = admin.firestore();

// Guarda un registro de llamada en Firestore
async function guardarLlamada({ empresaId, callSid, from, agente, industria, duracion, transcripcion, estado }) {
  try {
    const ref = db.collection('empresas').doc(empresaId).collection('llamadas').doc(callSid);
    await ref.set({
      callSid,
      from,
      agente,
      industria,
      duracion: duracion || 0,
      transcripcion: transcripcion || [],
      estado: estado || 'completada',
      fechaHora: admin.firestore.FieldValue.serverTimestamp(),
    }, { merge: true });
    console.log(`[Firebase] Llamada guardada: ${callSid}`);
  } catch (e) {
    console.error('[Firebase] Error guardando llamada:', e.message);
  }
}

// Guarda un lead captado durante la llamada
async function guardarLead({ empresaId, nombre, telefono, servicio, notas, agente }) {
  try {
    await db.collection('empresas').doc(empresaId).collection('leads').add({
      nombre: nombre || 'Sin nombre',
      telefono,
      servicio: servicio || '',
      notas: notas || '',
      agente,
      origen: 'llamada_voz',
      estado: 'nuevo',
      fechaHora: admin.firestore.FieldValue.serverTimestamp(),
    });
    console.log(`[Firebase] Lead guardado: ${nombre} - ${telefono}`);
  } catch (e) {
    console.error('[Firebase] Error guardando lead:', e.message);
  }
}

// Obtiene la empresa por su número Twilio
async function getEmpresaPorNumero(twilioNumber) {
  try {
    const snap = await db.collection('empresas')
      .where('twilioNumber', '==', twilioNumber)
      .limit(1)
      .get();
    if (snap.empty) return null;
    return { id: snap.docs[0].id, ...snap.docs[0].data() };
  } catch (e) {
    console.error('[Firebase] Error buscando empresa:', e.message);
    return null;
  }
}

// Actualiza contadores de llamadas de la empresa
async function incrementarContadorLlamadas(empresaId) {
  try {
    await db.collection('empresas').doc(empresaId).update({
      totalLlamadas: admin.firestore.FieldValue.increment(1),
      ultimaLlamada: admin.firestore.FieldValue.serverTimestamp(),
    });
  } catch (e) {
    // Silencioso — no crítico
  }
}

module.exports = { guardarLlamada, guardarLead, getEmpresaPorNumero, incrementarContadorLlamadas };
