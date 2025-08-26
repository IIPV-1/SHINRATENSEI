const ytdl = require('ytdl-core');
const yts = require('youtube-yts');
const ffmpeg = require('fluent-ffmpeg');
const NodeID3 = require('node-id3');
const fs = require('fs').promises;
const path = require('path');
const { randomBytes } = require('crypto');
const ytM = require('node-youtube-music');

const ytIdRegex = /(?:youtube\.com\/\S*(?:(?:\/e(?:mbed))?\/|watch\?(?:\S*?&?v\=))|youtu\.be\/)([a-zA-Z0-9_-]{6,11})/;

class YTDownloader {
    constructor() {
        this.tmpDir = path.join(process.cwd(), 'tmp');
        this.audioDir = path.join(process.cwd(), 'XeonMedia/audio');
        this.initDirs();
    }

    async initDirs() {
        try {
            await fs.mkdir(this.tmpDir, { recursive: true });
            await fs.mkdir(this.audioDir, { recursive: true });
        } catch (err) {
            console.error('Error creating directories:', err);
        }
    }

    static isYTUrl(url) {
        return ytIdRegex.test(url);
    }

    static getVideoID(url) {
        if (!this.isYTUrl(url)) throw new Error('Invalid YouTube URL');
        return ytIdRegex.exec(url)[1];
    }

    static async WriteTags(filePath, metadata) {
        try {
            const tags = {
                title: metadata.Title,
                artist: metadata.Artist,
                album: metadata.Album || '',
                year: metadata.Year || '',
                APIC: metadata.Image ? await this.fetchImageBuffer(metadata.Image) : undefined
            };
            NodeID3.write(tags, filePath);
        } catch (err) {
            console.error('Error writing tags:', err);
        }
    }

    static async fetchImageBuffer(url) {
        try {
            const res = await fetch(url);
            if (!res.ok) throw new Error(`HTTP error! status: ${res.status}`);
            return await res.buffer();
        } catch (err) {
            console.error('Error fetching image:', err);
            return undefined;
        }
    }

    static async search(query, options = {}) {
        try {
            const search = await yts.search({ query, hl: 'en', gl: 'US', ...options });
            return search.videos;
        } catch (err) {
            console.error('Search error:', err);
            return [];
        }
    }

    static async searchTrack(query) {
        try {
            const ytMusic = await ytM.searchMusics(query);
            return ytMusic.map(track => ({
                isYtMusic: true,
                title: `${track.title} - ${track.artists.map(x => x.name).join(' ')}`,
                artist: track.artists.map(x => x.name).join(' '),
                id: track.youtubeId,
                url: `https://youtu.be/${track.youtubeId}`,
                album: track.album?.name || '',
                duration: {
                    seconds: track.duration.totalSeconds,
                    label: track.duration.label
                },
                image: track.thumbnailUrl.replace('w120-h120', 'w600-h600')
            }));
        } catch (err) {
            console.error('Track search error:', err);
            return [];
        }
    }

    async downloadMusic(query) {
        try {
            const tracks = Array.isArray(query) ? query : await YTDownloader.searchTrack(query);
            if (!tracks.length) throw new Error('No tracks found');
            
            const track = tracks[0];
            const videoInfo = await ytdl.getInfo(track.url);
            
            const fileName = `${randomBytes(4).toString('hex')}.mp3`;
            const filePath = path.join(this.audioDir, fileName);
            
            const stream = ytdl(track.id, { filter: 'audioonly', quality: 'highestaudio' });
            
            await new Promise((resolve, reject) => {
                ffmpeg(stream)
                    .audioBitrate(128)
                    .audioCodec('libmp3lame')
                    .toFormat('mp3')
                    .save(filePath)
                    .on('end', resolve)
                    .on('error', reject);
            });

            await YTDownloader.WriteTags(filePath, {
                Title: track.title,
                Artist: track.artist,
                Image: track.image,
                Album: track.album,
                Year: videoInfo.videoDetails.publishDate?.split('-')[0] || ''
            });

            return {
                meta: track,
                path: filePath,
                size: (await fs.stat(filePath)).size
            };
        } catch (err) {
            console.error('Download error:', err);
            throw err;
        }
    }

    async mp3(url, metadata = {}, autoWriteTags = false) {
        try {
            const videoId = YTDownloader.isYTUrl(url) ? YTDownloader.getVideoID(url) : url;
            const videoUrl = `https://www.youtube.com/watch?v=${videoId}`;
            const videoInfo = await ytdl.getInfo(videoUrl);
            
            const fileName = `${randomBytes(4).toString('hex')}.mp3`;
            const filePath = path.join(this.audioDir, fileName);
            
            const stream = ytdl(videoUrl, { filter: 'audioonly', quality: 'highestaudio' });
            
            await new Promise((resolve, reject) => {
                ffmpeg(stream)
                    .audioBitrate(128)
                    .audioCodec('libmp3lame')
                    .toFormat('mp3')
                    .save(filePath)
                    .on('end', resolve)
                    .on('error', reject);
            });

            if (autoWriteTags || Object.keys(metadata).length === 0) {
                metadata = {
                    Title: videoInfo.videoDetails.title,
                    Artist: videoInfo.videoDetails.author?.name || '',
                    Album: videoInfo.videoDetails.author?.name || '',
                    Year: videoInfo.videoDetails.publishDate?.split('-')[0] || '',
                    Image: videoInfo.videoDetails.thumbnails.slice(-1)[0]?.url
                };
            }

            if (Object.keys(metadata).length > 0) {
                await YTDownloader.WriteTags(filePath, metadata);
            }

            return {
                meta: {
                    title: videoInfo.videoDetails.title,
                    channel: videoInfo.videoDetails.author?.name || '',
                    seconds: videoInfo.videoDetails.lengthSeconds,
                    image: videoInfo.videoDetails.thumbnails.slice(-1)[0]?.url
                },
                path: filePath,
                size: (await fs.stat(filePath)).size
            };
        } catch (err) {
            console.error('MP3 download error:', err);
            throw err;
        }
    }

    async mp4(url, quality = 'highest') {
        try {
            const videoId = YTDownloader.isYTUrl(url) ? YTDownloader.getVideoID(url) : url;
            const videoUrl = `https://www.youtube.com/watch?v=${videoId}`;
            const videoInfo = await ytdl.getInfo(videoUrl);
            
            const format = ytdl.chooseFormat(videoInfo.formats, {
                quality,
                filter: 'videoandaudio'
            });

            if (!format) throw new Error('No matching format found');

            return {
                title: videoInfo.videoDetails.title,
                thumb: videoInfo.videoDetails.thumbnails.slice(-1)[0],
                date: videoInfo.videoDetails.publishDate,
                duration: videoInfo.videoDetails.lengthSeconds,
                channel: videoInfo.videoDetails.ownerChannelName,
                quality: format.qualityLabel,
                contentLength: format.contentLength,
                description: videoInfo.videoDetails.description,
                videoUrl: format.url
            };
        } catch (err) {
            console.error('MP4 info error:', err);
            throw err;
        }
    }
}

module.exports = new YTDownloader();