const fs = require('fs').promises;
const path = require('path');
const { spawnSync } = require('child_process');
const fetch = require('node-fetch');
const ffmpeg = require('fluent-ffmpeg');
const webp = require('node-webpmux');
const { fileTypeFromBuffer } = require('file-type');
const settings = require('../settings');

const tmp = path.join(__dirname, '../tmp');

// Asegura que el directorio temporal exista
async function ensureTmpDir() {
    try {
        await fs.mkdir(tmp, { recursive: true });
        console.log('Directorio temporal creado o verificado:', tmp);
    } catch (error) {
        console.error('Error creando directorio temporal:', error);
        throw error;
    }
}

/**
 * Convierte una imagen o video a sticker WebP con metadatos
 * @param {Buffer} img Buffer de la imagen o video
 * @param {String} url URL de la imagen o video (opcional)
 * @param {String} packname Nombre del paquete de stickers
 * @param {String} author Autor del sticker
 * @returns {Promise<Buffer>} Buffer del sticker WebP
 */
async function sticker(img, url, packname = settings.packname, author = settings.author) {
    console.log('Iniciando creación de sticker con metadatos...');
    await ensureTmpDir();
    try {
        // Obtener el buffer desde la URL si se proporciona
        if (url) {
            console.log('Descargando desde URL:', url);
            const res = await fetch(url);
            if (res.status !== 200) throw new Error(`Error al descargar: ${res.statusText}`);
            img = await res.buffer();
            console.log('URL descargada, tamaño del buffer:', img.length, 'bytes');
        }

        // Verificar tipo de archivo
        console.log('Verificando tipo de archivo...');
        const type = await fileTypeFromBuffer(img);
        if (!type || !['image', 'video'].includes(type.mime.split('/')[0])) {
            throw new Error('Formato no soportado. Usa una imagen o video.');
        }
        console.log('Tipo de archivo:', type.mime);

        const inputPath = path.join(tmp, `${Date.now()}.${type.ext}`);
        const outputPath = path.join(tmp, `${Date.now()}.webp`);
        console.log('Rutas de archivos:', { inputPath, outputPath });

        // Guardar el buffer temporalmente
        console.log('Guardando buffer temporal...');
        await fs.writeFile(inputPath, img);

        // Configuración de FFmpeg para imágenes y videos
        const ffmpegOptions = [
            '-vcodec', 'libwebp',
            '-vf', 'scale=512:512:force_original_aspect_ratio=decrease,fps=15,pad=512:512:-1:-1:color=#00000000',
            '-loop', '0',
            '-an', // Sin audio
            '-vsync', '0',
            '-q:v', '80', // Calidad
            '-lossless', '0',
            '-compression_level', '6'
        ];
        console.log('Opciones de FFmpeg:', ffmpegOptions);

        // Procesar con FFmpeg
        console.log('Procesando con FFmpeg...');
        await new Promise((resolve, reject) => {
            ffmpeg(inputPath)
                .inputFormat(type.mime.includes('video') ? type.ext : 'image2') // Usar 'image2' para imágenes
                .outputOptions(ffmpegOptions)
                .format('webp')
                .on('end', () => {
                    console.log('FFmpeg procesó el archivo exitosamente');
                    resolve();
                })
                .on('error', (err) => {
                    console.error('Error en FFmpeg:', err);
                    reject(err);
                })
                .save(outputPath);
        });

        // Leer el archivo WebP generado
        console.log('Leyendo archivo WebP generado...');
        let webpBuffer = await fs.readFile(outputPath);

        // Agregar metadatos EXIF
        console.log('Agregando metadatos EXIF...');
        const imgWebp = new webp.Image();
        const exifData = {
            'sticker-pack-id': `sticker-${Date.now()}`,
            'sticker-pack-name': packname,
            'sticker-pack-publisher': author,
            'emojis': ['😀']
        };
        console.log('Metadatos EXIF:', exifData);
        const exifBuffer = Buffer.from([
            0x49, 0x49, 0x2A, 0x00, 0x08, 0x00, 0x00, 0x00,
            0x01, 0x00, 0x41, 0x57, 0x07, 0x00,
            ...Buffer.from(JSON.stringify(exifData), 'utf8')
        ]);
        await imgWebp.load(webpBuffer);
        imgWebp.exif = exifBuffer;
        webpBuffer = await imgWebp.save(null);
        console.log('Metadatos EXIF agregados, tamaño del buffer final:', webpBuffer.length, 'bytes');

        // Limpiar archivos temporales
        console.log('Limpiando archivos temporales...');
        await Promise.all([fs.unlink(inputPath), fs.unlink(outputPath)]).catch((err) => {
            console.error('Error al limpiar archivos temporales:', err);
        });

        return webpBuffer;
    } catch (error) {
        console.error('Error creando sticker:', error);
        throw error;
    }
}

/**
 * Convierte imagen/video a sticker usando FFmpeg (versión simplificada)
 * @param {Buffer} img Buffer de la imagen o video
 * @param {String} url URL de la imagen o video (opcional)
 * @returns {Promise<Buffer>} Buffer del sticker WebP
 */
async function stickerSimple(img, url) {
    console.log('Iniciando creación de sticker simple...');
    await ensureTmpDir();
    try {
        if (url) {
            console.log('Descargando desde URL:', url);
            const res = await fetch(url);
            if (res.status !== 200) throw new Error(`Error al descargar: ${res.statusText}`);
            img = await res.buffer();
            console.log('URL descargada, tamaño del buffer:', img.length, 'bytes');
        }

        const type = await fileTypeFromBuffer(img);
        if (!type || !['image', 'video'].includes(type.mime.split('/')[0])) {
            throw new Error('Formato no soportado. Usa una imagen o video.');
        }
        console.log('Tipo de archivo:', type.mime);

        const inputPath = path.join(tmp, `${Date.now()}.${type.ext}`);
        const outputPath = path.join(tmp, `${Date.now()}.webp`);
        console.log('Rutas de archivos:', { inputPath, outputPath });

        await fs.writeFile(inputPath, img);

        console.log('Procesando con FFmpeg...');
        await new Promise((resolve, reject) => {
            ffmpeg(inputPath)
                .inputFormat(type.mime.includes('video') ? type.ext : 'image2') // Usar 'image2' para imágenes
                .outputOptions([
                    '-vcodec', 'libwebp',
                    '-vf', 'scale=512:512:force_original_aspect_ratio=decrease,pad=512:512:-1:-1:color=#00000000',
                    '-an'
                ])
                .format('webp')
                .on('end', () => {
                    console.log('FFmpeg procesó el archivo exitosamente');
                    resolve();
                })
                .on('error', (err) => {
                    console.error('Error en FFmpeg:', err);
                    reject(err);
                })
                .save(outputPath);
        });

        console.log('Leyendo archivo WebP generado...');
        const webpBuffer = await fs.readFile(outputPath);
        console.log('Sticker simple creado, tamaño:', webpBuffer.length, 'bytes');

        console.log('Limpiando archivos temporales...');
        await Promise.all([fs.unlink(inputPath), fs.unlink(outputPath)]).catch((err) => {
            console.error('Error al limpiar archivos temporales:', err);
        });

        return webpBuffer;
    } catch (error) {
        console.error('Error en stickerSimple:', error);
        throw error;
    }
}

module.exports = {
    sticker,
    stickerSimple,
    support: {
        ffmpeg: true,
        ffmpegWebp: true
    }
};