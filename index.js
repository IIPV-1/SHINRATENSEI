const {
    makeWASocket,
    useMultiFileAuthState,
    DisconnectReason,
    fetchLatestBaileysVersion,
    makeCacheableSignalKeyStore,
    isJidBroadcast
} = require('@whiskeysockets/baileys');
const chalk = require('chalk');
const cfonts = require('cfonts');
const pino = require('pino');
const NodeCache = require('node-cache');
const PhoneNumber = require('awesome-phonenumber');
const qrcodeTerminal = require('qrcode-terminal');
const moment = require('moment-timezone');
const fs = require('fs');
const path = require('path');
const { Boom } = require('@hapi/boom');
const { spawn, spawnSync } = require('child_process'); // Añade esto con los otros requires

// Color text function
const color = (text, color) => {
    return !color ? chalk.green(text) : chalk.keyword(color)(text);
};

// Initial configuration
const authFolder = './auth_info';
const logger = pino({
    level: 'silent',
    transport: {
        target: 'pino-pretty',
        options: { colorize: true }
    }
});

// Display banner
cfonts.say('XD', {
    font: 'block',
    align: 'center',
    colors: ['#00FF00', '#FFFF00'],
    gradient: ['#00FF00', '#FFFF00'],
    space: false,
    letterSpacing: 1,
    lineHeight: 1,
    maxLength: '0'
});

// In-memory storage
const msgRetryCounterCache = new NodeCache();

// Session recovery functions
const cleanAuthSession = () => {
    try {
        if (fs.existsSync(authFolder)) {
            const files = fs.readdirSync(authFolder);
            for (const file of files) {
                fs.unlinkSync(path.join(authFolder, file));
            }
            console.log('🧹 Sesión limpia realizada');
        }
        return true;
    } catch (error) {
        console.error('Error limpiando sesión:', error);
        return false;
    }
};

const delay = (ms) => new Promise(resolve => setTimeout(resolve, ms));

// Antes de startBot(), añadir:
async function checkRequirements() {
    const requirements = {
        ffmpeg: {
            command: 'ffmpeg',
            args: ['-version'],
            success: '✓ FFmpeg instalado correctamente',
            fail: '❌ FFmpeg no está instalado o no está en PATH\n🔗 Descarga: https://ffmpeg.org/download.html'
        },
        ffprobe: {
            command: 'ffprobe',
            args: ['-version'],
            success: '✓ FFprobe instalado correctamente',
            fail: '❌ FFprobe no encontrado (viene con FFmpeg)'
        }
    };

    for (const [name, config] of Object.entries(requirements)) {
        try {
            const result = spawnSync(config.command, config.args);
            if (result.error || result.status !== 0) {
                console.error(config.fail);
                process.exit(1);
            }
            console.log(config.success);
        } catch (error) {
            console.error(`🚨 Error verificando ${name}:`, error.message);
            process.exit(1);
        }
    }
}


// Main function
async function startBot() {
    try {
        // Initial setup
        const { version } = await fetchLatestBaileysVersion();
        const { state, saveCreds } = await useMultiFileAuthState(authFolder);

        // Create WhatsApp connection with enhanced error handling
        const sock = makeWASocket({
            version,
            auth: {
                creds: state.creds,
                keys: makeCacheableSignalKeyStore(state.keys, logger)
            },
            browser: ['Ubuntu', 'Chrome', '20.0.04'],
            logger,
            msgRetryCounterCache,
            generateHighQualityLinkPreview: true,
            getMessage: async () => undefined,
            shouldIgnoreJid: jid => isJidBroadcast(jid),
            printQRInTerminal: false // We'll handle QR display ourselves
        });

        // Enhanced connection handler
        sock.ev.on('connection.update', async (update) => {
            const { connection, lastDisconnect, qr, isNewLogin } = update;

            if (qr) {
                qrcodeTerminal.generate(qr, { small: true });
                console.log('\nEscanea el código QR con tu WhatsApp');
            }

            if (connection === 'connecting') {
                console.log('↻ Conectando al servidor...');
            }

            if (connection === 'open') {
                console.log('✓ Conexión exitosa!');
                const phoneNumber = PhoneNumber('+' + sock.user.id.split(':')[0]);
                console.log(`📱 Número: ${phoneNumber.getNumber('international')}`);
            }

            if (isNewLogin) {
                console.log('🔑 Nueva sesión generada!');
            }

            if (connection === 'close') {
                const statusCode = lastDisconnect?.error?.output?.statusCode;
                const shouldReconnect = statusCode !== DisconnectReason.loggedOut;
                
                console.log(`🔌 Conexión cerrada (${statusCode || 'unknown'})`);
                
                if (statusCode === DisconnectReason.badSession) {
                    console.log('⚠️ Sesión corrupta detectada, limpiando...');
                    cleanAuthSession();
                }

                if (shouldReconnect) {
                    console.log('⌛ Reconectando en 5 segundos...');
                    await delay(5000);
                    startBot();
                } else {
                    console.log('× Sesión cerrada. Borra la carpeta auth_info y escanea de nuevo.');
                }
            }
        });

        // Handle credentials update
        sock.ev.on('creds.update', saveCreds);

        // Global error handlers
        process.on('unhandledRejection', (reason) => {
            if (String(reason).includes('Bad MAC')) {
                console.log('⚠️ Error de sesión detectado en unhandledRejection');
                cleanAuthSession();
                startBot();
            } else {
                console.error('Unhandled Rejection at:', reason);
            }
        });

        process.on('uncaughtException', (err) => {
            if (err.message.includes('Bad MAC') || err.message.includes('Session')) {
                console.log('⚠️ Error de sesión detectado en uncaughtException');
                cleanAuthSession();
                startBot();
            } else {
                console.error('Uncaught Exception:', err);
            }
        });

        // Handle SIGINT gracefully
        let isExiting = false;
        process.on('SIGINT', async () => {
            if (isExiting) {
                console.log('\nSaliendo...');
                process.exit(0);
            }
            isExiting = true;
            console.log('\nPresiona Ctrl+C nuevamente para salir o espera 5 segundos para continuar');
            setTimeout(() => {
                isExiting = false;
                console.log('Continúas en la sesión...');
            }, 5000);
        });

        // ******************************************
        // Conexión con main.js para manejar mensajes
        // ******************************************
        const { handleMessages } = require('./main');
        sock.ev.on('messages.upsert', async (m) => {
            try {
                await handleMessages(sock, m);
            } catch (error) {
                console.error(color('⚠️ Error procesando mensaje:', 'red'), error);
                // Opcional: enviar mensaje de error al usuario
                if (m?.messages?.[0]?.key?.remoteJid) {
                    await sock.sendMessage(m.messages[0].key.remoteJid, { 
                        text: '❌ Ocurrió un error al procesar tu solicitud' 
                    }).catch(err => console.error('Error al enviar mensaje de error:', err));
                }
            }
        });

    } catch (err) {
        console.error(color('Error crítico: ' + err.message, 'red'));
        if (err.message.includes('Bad MAC') || err.message.includes('Session')) {
            console.log('⚠️ Limpiando sesión corrupta...');
            cleanAuthSession();
        }
        setTimeout(startBot, 5000);
    }
}


checkRequirements();
// Start bot
startBot();