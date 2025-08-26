const yts = require('yt-search');
const ytdl = require('ytdl-core');
const fs = require('fs').promises;
const path = require('path');
const ffmpeg = require('fluent-ffmpeg');
const { randomBytes } = require('crypto');

async function playCommand(sock, chatId, message) {
    try {
        const text = message.message?.conversation || 
                     message.message?.extendedTextMessage?.text || 
                     message.message?.imageMessage?.caption || 
                     message.message?.videoMessage?.caption || '';
        
        const searchQuery = text.split(' ').slice(1).join(' ').trim();
        
        if (!searchQuery) {
            return await sock.sendMessage(chatId, { 
                text: "🎵 *Reproductor de Música*\n\nPor favor especifica una canción:\nEjemplo: `#play atención`",
                mentions: []
            }, { quoted: message });
        }

        // Buscar la canción
        const searchResult = await yts(searchQuery);
        if (!searchResult.videos.length) {
            return await sock.sendMessage(chatId, { 
                text: "🔍 No se encontraron canciones para tu búsqueda.",
                mentions: []
            }, { quoted: message });
        }

        // Obtener el primer resultado
        const video = searchResult.videos[0];
        const loadingMsg = await sock.sendMessage(chatId, {
            text: `⏳ Descargando: *${video.title}*\nDuración: ${video.timestamp}`,
            mentions: []
        });

        try {
            // Crear directorio temporal
            const tempDir = path.join(__dirname, '../temp');
            await fs.mkdir(tempDir, { recursive: true });
            
            // Opciones de descarga
            const fileName = `${randomBytes(4).toString('hex')}.mp3`;
            const filePath = path.join(tempDir, fileName);
            
            // Descargar y convertir
            const audioStream = ytdl(video.url, {
                filter: 'audioonly',
                quality: 'highestaudio',
            });

            await new Promise((resolve, reject) => {
                ffmpeg(audioStream)
                    .audioBitrate(128)
                    .audioCodec('libmp3lame')
                    .toFormat('mp3')
                    .save(filePath)
                    .on('end', resolve)
                    .on('error', reject);
            });

            // Verificar tamaño del archivo
            const stats = await fs.stat(filePath);
            const fileSize = stats.size;
            
            if (fileSize > 15 * 1024 * 1024) {
                await sock.sendMessage(chatId, {
                    text: `⚠️ Archivo muy grande (${(fileSize / (1024 * 1024)).toFixed(2)}MB). El límite de WhatsApp es 16MB.`,
                    mentions: []
                }, { quoted: message });
                await fs.unlink(filePath);
                return;
            }

            // Enviar el audio
            await sock.sendMessage(chatId, {
                audio: { url: filePath },
                mimetype: 'audio/mpeg',
                fileName: `${video.title}.mp3`,
                ptt: false
            }, { quoted: message });

            // Eliminar archivo temporal
            await fs.unlink(filePath);

        } catch (downloadError) {
            console.error('Error al descargar:', downloadError);
            await sock.sendMessage(chatId, {
                text: '❌ Error al descargar el audio. Por favor prueba con otra canción.',
                mentions: []
            }, { quoted: message });
        } finally {
            // Eliminar mensaje de carga
            try {
                if (loadingMsg?.key?.id) {
                    await sock.sendMessage(chatId, {
                        delete: loadingMsg.key
                    });
                }
            } catch (e) {
                console.error('Error eliminando mensaje:', e);
            }
        }

    } catch (error) {
        console.error('Error en comando play:', error);
        await sock.sendMessage(chatId, { 
            text: "⚠️ Ocurrió un error. Por favor intenta más tarde.",
            mentions: []
        }, { quoted: message });
    }
}

module.exports = {
    name: 'play',
    aliases: ['p', 'musica', 'reproducir'],
    description: 'Reproduce música desde YouTube',
    execute: async ({ sock, from, info, args, enviar }) => {
        await playCommand(sock, from, info);
    }
};