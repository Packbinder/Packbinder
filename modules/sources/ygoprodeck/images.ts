import type {ImageSource} from '../../../src/core/modules/source-module';
export const ygoprodeckImages: ImageSource = {
 attribution:{de:'Bilder: YGOPRODeck',en:'Images: YGOPRODeck'},hosts:['images.ygoprodeck.com'],minIntervalMs:1000,fields:['card_images'],
 url(ref,size){return /^\d+$/.test(ref)?`https://images.ygoprodeck.com/images/${size==='small'?'cards_small':'cards'}/${ref}.jpg`:null;},
};
