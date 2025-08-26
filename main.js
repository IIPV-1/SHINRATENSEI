const fs = require('fs');
const path = require('path');
const moment = require('moment-timezone');
const { color } = require('./lib/color');

// Configuración
const prefix = '+';
const CACHE_DURATION = 5 * 60 * 1000; // 5 minutos en milisegundos
const groupMetadataCache = new Map();

// Zonas horarias
const timezones = {
    'Argentina': 'America/Argentina/Buenos_Aires',
    'Bolivia': 'America/La_Paz',
    'Brasil': 'America/Sao_Paulo',
    'Chile': 'America/Santiago',
    'Colombia': 'America/Bogota',
    'Ecuador': 'America/Guayaquil',
    'España': 'Europe/Madrid',
    'México': 'America/Mexico_City',
    'Paraguay': 'America/Asuncion',
    'Perú': 'America/Lima',
    'Uruguay': 'America/Montevideo',
    'Venezuela': 'America/Caracas'
};

// Comandos básicos
const baseCommands = {
    ping: {
        description: 'Responde con Pong',
        execute: async ({ enviar, from }) => {
            await enviar(from, '🏓 ¡Pong!');
        }
    },
    hora: {
        description: 'Muestra la hora en países sudamericanos y España',
        execute: async ({ enviar, from }) => {
            try {
                let response = '⏰ *Horas actuales:*\n\n';
                const currentDate = moment();

                for (const [pais, zona] of Object.entries(timezones)) {
                    const hora = currentDate.clone().tz(zona).format('HH:mm:ss');
                    const fecha = currentDate.clone().tz(zona).format('DD/MM/YYYY');
                    response += `📍 *${pais}:*\n🕒 ${hora}\n📅 ${fecha}\n\n`;
                }

                await enviar(from, response.trim());
            } catch (error) {
                console.error(color('Error en comando hora:', 'red'), error);
                await enviar(from, '❌ Error al obtener la hora');
            }
        }
    }
};

// Cargar comandos externos
const loadExternalCommands = () => {
    const commands = {};
    const commandsDir = path.join(__dirname, 'commands');

    if (!fs.existsSync(commandsDir)) {
        console.log(color('⚠️ Carpeta "commands" no encontrada', 'yellow'));
        return commands;
    }

    const commandFiles = fs.readdirSync(commandsDir)
        .filter(file => file.endsWith('.js') && !file.startsWith('_'));

    for (const file of commandFiles) {
        try {
            const commandPath = path.join(commandsDir, file);
            const command = require(commandPath);
            
            if (!command.name || !command.execute) {
                console.log(color(`⚠️ El archivo ${file} no exporta un comando válido`, 'yellow'));
                continue;
            }

            commands[command.name.toLowerCase()] = command;
            console.log(color(`✅ Comando cargado: ${command.name}`, 'green'));

            if (Array.isArray(command.aliases)) {
                command.aliases.forEach(alias => {
                    commands[alias.toLowerCase()] = command;
                    console.log(color(`   ↳ Alias registrado: ${alias}`, 'blue'));
                });
            }
        } catch (error) {
            console.error(color(`❌ Error cargando ${file}:`, 'red'), error);
        }
    }

    return commands;
};

// Combinar comandos
const allCommands = { ...baseCommands, ...loadExternalCommands() };

// Obtener metadatos del grupo con caché
async function getGroupMetadata(sock, chatId) {
    const cached = groupMetadataCache.get(chatId);
    if (cached && Date.now() - cached.timestamp < CACHE_DURATION) {
        return cached.metadata;
    }

    try {
        const metadata = await sock.groupMetadata(chatId);
        groupMetadataCache.set(chatId, { metadata, timestamp: Date.now() });
        return metadata;
    } catch (error) {
        console.error(color('Error al obtener metadatos del grupo:', 'red'), error);
        throw error;
    }
}

// Handler principal de mensajes
async function handleMessages(sock, messageUpdate) {
    if (!messageUpdate?.messages?.length) return;

    const msg = messageUpdate.messages[0];
    if (!msg?.message) return;

    const chatId = msg.key.remoteJid;
    const from = chatId;
    const userMsg = getMessageContent(msg).trim();

    if (!userMsg.startsWith(prefix)) return;

    try {
        const { isGroup, groupMetadata, groupMembers, isGroupAdmins, botNumber } = await getChatContext(sock, chatId, msg);
        const [cmdName, ...argsArray] = userMsg.slice(prefix.length).split(/\s+/);
        const command = allCommands[cmdName.toLowerCase()];

        if (!command) {
            await sendMessage(sock, chatId, `❌ Comando no reconocido. Usa ${prefix}help`);
            return;
        }

        await executeCommand(command, {
            sock,
            from,
            info: msg,
            args: argsArray,
            isGroup,
            isGroupAdmins,
            groupMembers,
            botNumber,
            isAnnounce: groupMetadata?.announce || false,
            enviar: (jid, text, options = {}) => sendMessage(sock, jid, text, options)
        });

    } catch (error) {
        console.error(color('Error en handleMessages:', 'red'), error);
        await handleError(sock, chatId, error);
    }
}

// Funciones auxiliares
function getMessageContent(msg) {
    return (
        msg.message?.conversation ||
        msg.message?.extendedTextMessage?.text ||
        msg.message?.imageMessage?.caption ||
        msg.message?.videoMessage?.caption ||
        ''
    );
}

// En la función getChatContext (main.js), modifica:
async function getChatContext(sock, chatId, msg) {
    const isGroup = chatId.endsWith('@g.us');
    let groupMetadata = null;
    let groupMembers = [];
    let isGroupAdmins = false;
    const botNumber = sock.user?.id ? sock.user.id.split(':')[0] + '@s.whatsapp.net' : null;

    if (isGroup) {
        try {
            groupMetadata = await getGroupMetadata(sock, chatId);
            groupMembers = groupMetadata.participants || [];
            isGroupAdmins = groupMetadata.participants.some(
                p => p.id === msg.key.participant && ['admin', 'superadmin'].includes(p.admin)
            );
        } catch (error) {
            console.error('Error obteniendo metadatos del grupo:', error);
        }
    }

    return { isGroup, groupMetadata, groupMembers, isGroupAdmins, botNumber };
}

async function executeCommand(command, context) {
    try {
        await command.execute(context);
    } catch (error) {
        console.error(color(`Error ejecutando ${command.name}:`, 'red'), error);
        throw error;
    }
}

async function sendMessage(sock, jid, text, options = {}) {
    try {
        return await sock.sendMessage(jid, { 
            text,
            mentions: options.mentions || [] 
        }, { 
            quoted: options.quoted 
        });
    } catch (error) {
        console.error(color(`Error al enviar mensaje a ${jid}:`, 'red'), error);
        throw error;
    }
}

async function handleError(sock, chatId, error) {
    if (!chatId) return;

    let errorMessage = '⚠️ Error al procesar el comando';
    if (error.message.includes('Bad MAC') || error.message.includes('bad decrypt')) {
        errorMessage += '\n⚠️ El mensaje podría ser un "view once" ya visto.';
    } else if (error.message.includes('rate-overlimit')) {
        errorMessage = '⚠️ Límite de solicitudes alcanzado. Por favor, espera un momento.';
    } else if (error.message.includes('connection closed')) {
        errorMessage = '⚠️ Error de conexión con WhatsApp. Intenta de nuevo más tarde.';
    }

    await sendMessage(sock, chatId, errorMessage);
}

module.exports = { handleMessages };