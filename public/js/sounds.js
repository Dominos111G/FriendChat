let s_status = true
function playSound(soundName){
    if(!s_status){
        return 
    }
    let sound;
    try {
        sound = new Audio(`../sounds/${soundName}.mp3`);
        sound.play().catch((error) => {
            console.error(`Error playing ${soundName} sound:`, error);
        });
    } catch (err) {
        console.error(`Error loading ${soundName} sound:`, err);
    }
}
function getSoundStatus(defaultValue = true) {
    const value = `; ${document.cookie}`;
    const parts = value.split(`; SoundStatus=`);
  
    if (parts.length === 2) {
        const cookieVal = parts.pop().split(';').shift();
        return cookieVal === 'true';
    }
  
    return defaultValue;
}
function setSoundStatus(isEnabled) {
    const days = 30;
    const date = new Date();
    date.setTime(date.getTime() + (days * 24 * 60 * 60 * 1000));
    const expires = `expires=${date.toUTCString()}`;
    
    // path=/ sprawia, że ciasteczko działa na wszystkich podstronach serwisu
    document.cookie = `SoundStatus=${isEnabled}; ${expires}; path=/; SameSite=Lax`;
}
function mute(newv){
    s_status = newv
}
s_status = getSoundStatus();