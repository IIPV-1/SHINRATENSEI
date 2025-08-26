module.exports = async (sock, chatId, userId) => {
    try {
        const metadata = await sock.groupMetadata(chatId);
        const isSenderAdmin = metadata.participants.find(
            p => p.id === userId
        )?.admin !== undefined;
        return { isSenderAdmin };
    } catch (error) {
        console.error('Error en isAdmin:', error);
        return { isSenderAdmin: false };
    }
};