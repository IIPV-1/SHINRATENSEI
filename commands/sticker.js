const { downloadMediaMessage } = require('@whiskeysockets/baileys');
const fs = require('fs').promises;
const path = require('path');
const { fileTypeFromBuffer } = require('file-type');
const { sticker, stickerSimple } = require('../lib/sticker');
const settings = require('../settings');

class StickerCreator {
    constructor() {
        this.tempDir = path.join(__dirname, '../tmp');
        this.maxVideoDuration = 30; // segundos
        this.maxFileSize = settings.maxFileSize * 1024 * 1024; // Convertir MB a bytes
        console.log('StickerCreator inicializado con maxFileSize:', settings.maxFileSize, 'MB');
    }

    async execute({ sock, from, info, args = [], enviar }) {  // Asegurar que args sea array
        console.log('Ejecutando comando #sticker con args:', args);
        try {
            // 1. Obtener el mensaje objetivo
            console.log('Obteniendo mensaje objetivo...');
            const targetMsg = this.getTargetMessage(info, from);
            console.log('Mensaje objetivo:', JSON.stringify(targetMsg, null, 2));

            // 2. Procesar parámetros (asegurar que args sea array)
            const { emoji, isHighQuality, isAnimated } = this.processArgs(Array.isArray(args) ? args : []);
            console.log('Parámetros procesados:', { emoji, isHighQuality, isAnimated });

            // 3. Validar tipo de medio
            console.log('Validando tipo de medio...');
            const { mediaType, mediaMessage } = this.validateMediaType(targetMsg);
            if (!mediaType) {
                console.log('No se encontró medio válido, enviando info de uso');
                return this.sendUsageInfo(from, info, enviar);
            }
            console.log('Tipo de medio detectado:', mediaType);

            // 4. Verificar tamaño y duración
            console.log('Verificando tamaño y duración...');
            if (mediaMessage?.fileLength > this.maxFileSize) {
                throw new Error(`El archivo excede el tamaño máximo de ${settings.maxFileSize}MB`);
            }
            if (mediaType === 'videoMessage' && mediaMessage.seconds > this.maxVideoDuration) {
                throw new Error(`El video excede la duración máxima de ${this.maxVideoDuration}s`);
            }

            // 5. Descargar el archivo
            console.log('Descargando medio...');
            const mediaBuffer = await this.downloadMedia(sock, targetMsg);
            console.log('Medio descargado, tamaño:', mediaBuffer.length, 'bytes');

            // 6. Crear el sticker
            console.log('Creando sticker...');
            const stickerBuffer = isHighQuality || isAnimated
                ? await sticker(mediaBuffer, null, settings.packname, settings.author)
                : await stickerSimple(mediaBuffer, null);
            console.log('Sticker creado, tamaño:', stickerBuffer.length, 'bytes');

            // 7. Enviar el sticker
            console.log('Enviando sticker al chat:', from);
            await sock.sendMessage(from, { sticker: stickerBuffer }, { quoted: info });
            console.log('Sticker enviado exitosamente');

        } catch (error) {
            console.error('Error en comando sticker:', error);
            await this.sendError(from, info, error, enviar);
        }
    }

    getTargetMessage(info, from) {
        const quoted = info.message?.extendedTextMessage?.contextInfo;
        return quoted?.quotedMessage ? {
            key: {
                remoteJid: from,
                id: quoted.stanzaId,
                participant: quoted.participant
            },
            message: quoted.quotedMessage
        } : info;
    }

    processArgs(args = []) {
        // Asegurar que args sea array
        if (!Array.isArray(args)) args = [];

        return {
            emoji: args.find(arg => arg.match(/[\p{Emoji}]/u)) || '✨',
            isHighQuality: args.includes('--hq'),
            isAnimated: args.includes('--animated')
        };
    }

    validateMediaType(targetMsg) {
        const message = targetMsg.message || {};
        let mediaMessage = null;
        let mediaType = null;

        // Verificar mensajes "view once"
        const viewOnceContent = message.viewOnceMessage || message.viewOnceMessageV2 || message.viewOnceMessageV2Extension;
        if (viewOnceContent) {
            mediaMessage = viewOnceContent.message?.imageMessage || viewOnceContent.message?.videoMessage;
            mediaType = mediaMessage?.imageMessage ? 'imageMessage' : 'videoMessage';
            return { mediaType, mediaMessage };
        }

        // Verificar otros tipos de mensajes
        if (message.imageMessage) {
            mediaType = 'imageMessage';
            mediaMessage = message.imageMessage;
        } else if (message.videoMessage) {
            mediaType = 'videoMessage';
            mediaMessage = message.videoMessage;
        } else if (message.stickerMessage && !message.stickerMessage.isAnimated) {
            mediaType = 'stickerMessage';
            mediaMessage = message.stickerMessage;
        }

        return { mediaType, mediaMessage };
    }

    async downloadMedia(sock, targetMsg) {
        try {
            const mediaBuffer = await downloadMediaMessage(
                targetMsg,
                'buffer',
                {},
                { reuploadRequest: sock.updateMediaMessage }
            );
            if (!mediaBuffer || mediaBuffer.length === 0) {
                throw new Error('No se pudo descargar el archivo o el buffer está vacío');
            }

            // Validar tipo de archivo
            const type = await fileTypeFromBuffer(mediaBuffer);
            if (!type || !['image', 'video'].includes(type.mime.split('/')[0])) {
                throw new Error('Formato no soportado. Usa una imagen o video.');
            }

            if (mediaBuffer.length > this.maxFileSize) {
                throw new Error(`El archivo excede el tamaño máximo de ${settings.maxFileSize}MB`);
            }

            return mediaBuffer;
        } catch (error) {
            console.error('Error en downloadMedia:', error);
            throw error;
        }
    }

    async sendUsageInfo(from, info, enviar) {
        const usageText = `🖼️ *Sticker Avanzado*\n\n`
            + `📌 Para imágenes:\n`
            + `• #sticker [emoji]\n`
            + `• Responde a una imagen\n\n`
            + `🎥 Para videos:\n`
            + `• #sticker [--hq] [--animated] [emoji]\n`
            + `• Videos hasta ${this.maxVideoDuration}s\n`
            + `• Hasta ${settings.maxFileSize}MB de tamaño\n\n`
            + `⚠️ Nota: No soporta mensajes "view once" ya vistos\n`
            + `✨ Ejemplo: #sticker --hq 🎥`;
        await enviar(from, usageText, { quoted: info });
    }

    async sendError(from, info, error, enviar) {
        let errorText = `❌ *Error al crear sticker*\n\n`
            + `Posibles soluciones:\n`
            + `• Verifica que el archivo no sea muy grande (máximo ${settings.maxFileSize}MB)\n`
            + `• Para videos, usa formato MP4/MOV y menos de ${this.maxVideoDuration}s\n`
            + `• Intenta con #sticker --hq para mejor calidad\n`
            + `• Los mensajes "view once" ya vistos no son compatibles\n\n`
            + `ℹ️ Soporta: imágenes (JPG/PNG) y videos cortos (MP4/MOV)`;

        if (error.message.includes('Bad MAC')) {
            errorText += `\n⚠️ Error específico: No se pudo descifrar el mensaje. Es probable que sea un "view once" ya visto.`;
        } else if (error.message.includes('excede el tamaño')) {
            errorText += `\n⚠️ Error específico: ${error.message}`;
        } else if (error.message.includes('Formato no soportado')) {
            errorText += `\n⚠️ Error específico: ${error.message}`;
        } else {
            errorText += `\n⚠️ Error: ${error.message}`;
        }

        await enviar(from, errorText, { quoted: info });
    }
}

module.exports = {
    name: 'sticker',
    aliases: ['s', 'stk'],
    description: 'Convierte imágenes y videos en stickers de alta calidad',
    execute: async ({ sock, from, info, args = [], enviar }) => { // Asegurar args sea array
        const stickerCreator = new StickerCreator();
        await stickerCreator.execute({ sock, from, info, args, enviar });
    }
};