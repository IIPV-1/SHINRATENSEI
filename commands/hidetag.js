const settings = require('../settings');
const { downloadContentFromMessage } = require('@whiskeysockets/baileys');
const fs = require('fs').promises;
const path = require('path');

class TagHandler {
    constructor() {
        this.maxTagLimit = settings.maxTagLimit || 50;
        this.stickerPath = './assets/sticktag.webp'; // Ruta del sticker para no-admins
        console.log('TagHandler mejorado inicializado');
    }

    async execute({ sock, from, info, args = [], isGroup, isGroupAdmins, groupMembers, BotNumber, enviar }) {
        try {
            // Validaciones básicas
            if (!isGroup) {
                await this.sendStickerResponse(sock, from, '❌ Solo funciona en grupos');
                return;
            }

            if (!await this.isBotAdmin(sock, from)) {
                await enviar(from, "🤖 El bot necesita ser administrador", info);
                return;
            }

            if (!isGroupAdmins) {
                await this.sendStickerResponse(sock, from, '🔒 Solo para admins');
                return;
            }

            // Procesar mensaje citado (multimedia)
            const quotedMsg = info.message?.extendedTextMessage?.contextInfo?.quotedMessage;
            if (quotedMsg) {
                await this.handleMediaTag(sock, from, info, args, quotedMsg, groupMembers, BotNumber);
                return;
            }

            // Tag de texto normal
            await this.handleTextTag(sock, from, info, args, groupMembers, BotNumber);

        } catch (error) {
            console.error("Error en tag avanzado:", error);
            await this.sendStickerResponse(sock, from, '⚠️ Error: ' + error.message);
        }
    }

    async handleMediaTag(sock, chatId, originalMsg, args, quotedMsg, members, botNumber) {
        const validMembers = this.getValidMembers(members, botNumber);
        const caption = args.length > 0 ? args.join(' ') : "📢 Notificación grupal";

        // Determinar tipo de medio
        if (quotedMsg.imageMessage) {
            const mediaBuffer = await this.downloadMedia(quotedMsg.imageMessage, 'image');
            await sock.sendMessage(chatId, {
                image: mediaBuffer,
                caption: caption,
                mentions: validMembers
            }, { quoted: originalMsg });
            
        } else if (quotedMsg.videoMessage) {
            const mediaBuffer = await this.downloadMedia(quotedMsg.videoMessage, 'video');
            await sock.sendMessage(chatId, {
                video: mediaBuffer,
                caption: caption,
                mentions: validMembers
            }, { quoted: originalMsg });
            
        } else if (quotedMsg.documentMessage) {
            const mediaBuffer = await this.downloadMedia(quotedMsg.documentMessage, 'document');
            await sock.sendMessage(chatId, {
                document: mediaBuffer,
                fileName: quotedMsg.documentMessage.fileName || 'documento',
                caption: caption,
                mentions: validMembers
            }, { quoted: originalMsg });
            
        } else {
            await this.handleTextTag(sock, chatId, originalMsg, args, members, botNumber);
        }
    }

    async handleTextTag(sock, chatId, originalMsg, args, members, botNumber) {
        const validMembers = this.getValidMembers(members, botNumber);
        const message = args.length > 0 ? args.join(' ') : "📢 ¡Atención por favor!";
        
        await sock.sendMessage(chatId, {
            text: message,
            mentions: validMembers
        }, { quoted: originalMsg });
    }

    async downloadMedia(message, type) {
        const stream = await downloadContentFromMessage(message, type);
        let buffer = Buffer.from([]);
        for await (const chunk of stream) {
            buffer = Buffer.concat([buffer, chunk]);
        }
        return buffer;
    }

    async sendStickerResponse(sock, chatId, text) {
        try {
            // Enviar sticker si existe
            if (fs.existsSync(this.stickerPath)) {
                const stickerBuffer = await fs.readFile(this.stickerPath);
                await sock.sendMessage(chatId, { sticker: stickerBuffer });
            }
            // Enviar texto adicional
            if (text) {
                await sock.sendMessage(chatId, { text: text });
            }
        } catch (error) {
            console.error("Error enviando sticker:", error);
            await sock.sendMessage(chatId, { text: text || '⚠️ Error' });
        }
    }

    async isBotAdmin(sock, groupId) {
        try {
            const metadata = await sock.groupMetadata(groupId);
            const botId = sock.user.id.split(':')[0] + '@s.whatsapp.net';
            return metadata.participants.find(p => p.id === botId)?.admin === 'admin';
        } catch {
            return false;
        }
    }

    getValidMembers(members, botNumber) {
        return (members || [])
            .filter(m => {
                const id = typeof m === 'object' ? m.id : m;
                return id && id !== botNumber && id.includes('@s.whatsapp.net');
            })
            .map(m => typeof m === 'object' ? m.id : m)
            .slice(0, this.maxTagLimit);
    }
}

module.exports = {
    name: 'tag',
    aliases: ['hidetag', 'notify'],
    description: 'Notifica con menciones ocultas soportando multimedia y stickers',
    execute: async (params) => {
        await new TagHandler().execute(params);
    }
};