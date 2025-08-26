const { downloadContentFromMessage } = require('@whiskeysockets/baileys');
const fs = require('fs').promises;
const path = require('path');
const { fileTypeFromBuffer } = require('file-type');
const NodeCache = require('node-cache'); // Para persistencia entre reinicios

// Cache de mensajes procesados (dura 24 horas)
const messageCache = new NodeCache({ stdTTL: 86400 });

class ViewOnceHandler {
    constructor() {
        this.tempDir = path.join(__dirname, '../temp');
    }

    async execute({ sock, from, info, args, enviar }) {
        try {
            const messageId = info.key.id;
            
            // 1. Verificar si ya se procesó este mensaje
            if (messageCache.has(messageId)) {
                return await enviar(from, 
                    '⚠️ *Este mensaje viewOnce ya fue mostrado*',
                    { quoted: info }
                );
            }

            // 2. Verificar si es respuesta a un mensaje
            const quoted = info.message?.extendedTextMessage?.contextInfo;
            if (!quoted?.quotedMessage) {
                return await enviar(from, 
                    '🔍 *Uso correcto:*\nResponde a un mensaje viewOnce con:\n#viewonce o #ver',
                    { quoted: info }
                );
            }

            // 3. Detectar viewOnce (compatible con todas las versiones)
            const viewOnceContent = this.detectViewOnce(quoted.quotedMessage);
            if (!viewOnceContent) {
                return await enviar(from, 
                    '❌ *No es un viewOnce válido*\nSolo funciona con fotos/videos "Solo se ve una vez"',
                    { quoted: info }
                );
            }

            // 4. Procesar el contenido
            const { buffer, isImage, mimetype } = await this.processViewOnce(viewOnceContent);

            // 5. Enviar el archivo recuperado (solo una vez)
            await this.sendRecoveredMedia(sock, from, info, buffer, isImage, mimetype);
            
            // 6. Marcar como procesado
            messageCache.set(messageId, true);

        } catch (error) {
            console.error('Error en ViewOnceHandler:', error);
            await this.handleError(enviar, from, info, error);
        }
    }

    detectViewOnce(quotedMessage) {
        const viewOnceTypes = [
            quotedMessage.viewOnceMessage,
            quotedMessage.viewOnceMessageV2,
            quotedMessage.viewOnceMessageV2Extension
        ];
        const viewOnceContent = viewOnceTypes.find(Boolean);
        
        if (!viewOnceContent) return null;
        
        const mediaContent = viewOnceContent.message || viewOnceContent;
        return mediaContent.imageMessage || mediaContent.videoMessage;
    }

    async processViewOnce(mediaMessage) {
        const isImage = !!mediaMessage.imageMessage || 
                       mediaMessage.mimetype?.includes('image');
        const mediaType = isImage ? 'image' : 'video';

        const stream = await downloadContentFromMessage(mediaMessage, mediaType);
        let buffer = Buffer.from([]);
        
        for await (const chunk of stream) {
            buffer = Buffer.concat([buffer, chunk]);
        }

        if (buffer.length === 0) {
            throw new Error('El contenido está vacío');
        }

        const fileInfo = await fileTypeFromBuffer(buffer) || {};
        return { 
            buffer, 
            isImage, 
            mimetype: fileInfo.mime || mediaMessage.mimetype 
        };
    }

    async sendRecoveredMedia(sock, from, info, buffer, isImage, mimetype) {
        await fs.mkdir(this.tempDir, { recursive: true });
        const fileExt = mimetype.split('/')[1] || (isImage ? 'jpg' : 'mp4');
        const tempFile = path.join(this.tempDir, `viewonce_${Date.now()}.${fileExt}`);
        
        try {
            await fs.writeFile(tempFile, buffer);
            
            await sock.sendMessage(from, {
                [isImage ? 'image' : 'video']: { 
                    url: tempFile,
                    mimetype: mimetype
                },
                caption: `🔓 ${isImage ? 'Foto' : 'Video'} viewOnce recuperado`,
                mentions: []
            }, { quoted: info });

        } finally {
            await fs.unlink(tempFile).catch(() => {});
        }
    }

    async handleError(enviar, from, info, error) {
        let errorMsg = '❌ *Error al recuperar el viewOnce*';
        
        if (error.message.includes('Bad MAC') || error.message.includes('bad decrypt')) {
            errorMsg += '\n⚠️ El mensaje ya fue visto o está corrupto';
        } else if (error.message.includes('not found')) {
            errorMsg += '\n⚠️ No se encontró contenido para recuperar';
        } else {
            errorMsg += `\n🔧 Error: ${error.message}`;
        }

        await enviar(from, errorMsg, { quoted: info });
    }
}

module.exports = {
    name: 'viewonce',
    aliases: ['ver', 'once', 'vonce'],
    description: 'Muestra mensajes viewOnce UNA sola vez (fotos/videos que se autodestruyen)',
    execute: async ({ sock, from, info, args, enviar }) => {
        const handler = new ViewOnceHandler();
        await handler.execute({ sock, from, info, args, enviar });
    }
};