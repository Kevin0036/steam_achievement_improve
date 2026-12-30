/** 好友功能预览用的假好友。名字和头像都是编的，游戏封面取本机 Steam 缓存。 */

const svg = (body) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'>${body}</svg>`)}`;

export const FRIENDS = [
    { id: '10203041', name: '北风', species: 'fox', avatar: svg(`<rect width='64' height='64' fill='#f2b27a'/><circle cx='44' cy='20' r='9' fill='#ffe9c9'/><path d='M0 64 22 26 38 50 46 40 64 64z' fill='#b8542d'/><path d='M22 26 29 37 22 41 15 38z' fill='#ffe9c9'/>`) },
    { id: '10203042', name: 'Mio', species: 'bunny', avatar: svg(`<rect width='64' height='64' fill='#ffd9e4'/><circle cx='32' cy='34' r='18' fill='#e0628e'/><circle cx='26' cy='28' r='5' fill='#fff'/><path d='M20 44q12 9 24 0' stroke='#fff' stroke-width='3' fill='none'/>`) },
    { id: '10203043', name: '夜航船', species: 'penguin', avatar: svg(`<rect width='64' height='64' fill='#16345f'/><circle cx='46' cy='18' r='7' fill='#cfe4ff'/><path d='M12 40h40l-8 12H20z' fill='#5fa0f0'/><path d='M31 14v24H16z' fill='#cfe4ff'/>`) },
    { id: '10203044', name: '薄荷糖', species: 'frog', avatar: svg(`<rect width='64' height='64' fill='#d6f5e0'/><path d='M32 10c18 10 18 34 0 44-18-10-18-34 0-44z' fill='#4fae74'/><path d='M32 12v40' stroke='#d6f5e0' stroke-width='3'/>`) },
    { id: '10203045', name: '芋泥波波', species: 'bear', avatar: svg(`<rect width='64' height='64' fill='#7a5fc4'/><path d='M16 22h32l-5 32H21z' fill='#e4dbff'/><circle cx='26' cy='46' r='4' fill='#4b3590'/><circle cx='36' cy='48' r='4' fill='#4b3590'/><path d='M38 22 44 8' stroke='#ffd6ec' stroke-width='4'/>`) },
    { id: '10203046', name: '小满', species: 'duck', avatar: svg(`<rect width='64' height='64' fill='#ffe58a'/><circle cx='32' cy='34' r='15' fill='#f3a51d'/><path d='M32 8v8M12 22l6 5M52 22l-6 5' stroke='#f3a51d' stroke-width='4'/>`) },
];

const local = (appid, files) => ({
    capsule: [`/assets/${appid}/${files.capsule}`],
    hero: [`/assets/${appid}/${files.hero}`],
    header: [],
    logo: [],
});

export const GAMES = {
    1245620: { name: '艾尔登法环', total: 42, rare: 12, art: local(1245620, { capsule: 'library_600x900.jpg', hero: 'library_hero.jpg' }) },
    367520: { name: '空洞骑士', total: 63, rare: 27, art: local(367520, { capsule: '1eebc7e077ee345f126df35cd99c124273c4e4e3/library_capsule.jpg', hero: '0daf3933d392d7bb7c5a890917e20c917fcc458e/library_hero.jpg' }) },
    1030300: { name: '空洞骑士：丝之歌', total: 52, rare: 23, art: local(1030300, { capsule: '5a63944159e3d0bf21246b87faaaf87bed08ce36/library_capsule.jpg', hero: '76b04e3e326ddf123c44996fc01c53feb2ecfd03/library_hero.jpg' }) },
    413150: { name: '星露谷物语', total: 49, rare: 21, art: local(413150, { capsule: 'library_600x900.jpg', hero: 'library_hero.jpg' }) },
    504230: { name: '蔚蓝', total: 32, rare: 14, art: local(504230, { capsule: 'library_600x900.jpg', hero: 'library_hero.jpg' }) },
    2358720: { name: '黑神话：悟空', total: 81, rare: 30, art: local(2358720, { capsule: 'library_600x900_schinese.jpg', hero: 'library_hero.jpg' }) },
    1086940: { name: '博德之门 3', total: 54, rare: 25, art: local(1086940, { capsule: 'library_600x900.jpg', hero: 'library_hero.jpg' }) },
    261570: { name: '奥日与黑暗森林', total: 57, rare: 18, art: local(261570, { capsule: 'library_600x900.jpg', hero: 'library_hero.jpg' }) },
};

export const playing = (friend, appid, minutes = 0) => ({
    ...friend, mode: 'game', key: String(appid), appid, game: GAMES[appid].name, art: GAMES[appid].art.capsule,
    since: Date.now() - minutes * 60000,
});
export const online = (friend) => ({ ...friend, mode: 'online', key: '', appid: 0, game: '', art: [], since: 0 });

const NEWS = [[0, 367520, 1], [3, 504230, 2], [0, 1245620, 3], [1, 413150, 3], [4, 2358720, 4], [2, 1086940, 4], [5, 261570, 5], [1, 1030300, 6], [3, 367520, 6]];
/** 最近几天打满的卡 */
export const news = (count) => NEWS.slice(0, count).map(([who, appid, days]) => {
    const friend = FRIENDS[who];
    const game = GAMES[appid];
    return {
        key: `${friend.id}:${appid}`, friend,
        card: {
            appid, name: game.name, total: game.total, rare: game.rare, common: game.total - game.rare, unrated: 0,
            completedAt: Math.floor(Date.now() / 1000) - days * 86400, art: game.art,
            owner: { persona: friend.name, avatar: friend.avatar },
        },
    };
});
