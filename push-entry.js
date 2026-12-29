import { Capacitor } from '@capacitor/core';
import { PushNotifications } from '@capacitor/push-notifications';

let listenersReady = false;
let activeDb = null;
let activeUserId = null;
let currentToken = null;

async function saveToken(token) {
  if (!activeDb || !activeUserId || !token) return;
  const { error } = await activeDb.from('sna_push_tokens').upsert({
    token,
    user_id: activeUserId,
    platform: 'android',
    updated_at: new Date().toISOString()
  }, { onConflict: 'token' });

  if (error) console.error('SNA token save failed:', error.message);
}

window.SNA_PUSH_INIT = async function(db, userId) {
  try {
    if (!Capacitor.isNativePlatform() ||
        Capacitor.getPlatform() !== 'android') return;

    activeDb = db;
    activeUserId = userId;

    if (!listenersReady) {
      listenersReady = true;

      await PushNotifications.addListener('registration', async result => {
        currentToken = result.value;
        await saveToken(currentToken);
      });

      await PushNotifications.addListener('registrationError', error => {
        console.error('SNA push registration error:', error);
      });

      await PushNotifications.addListener('pushNotificationReceived', notification => {
        console.log('SNA notification received:', notification);
      });

      await PushNotifications.addListener('pushNotificationActionPerformed', action => {
        console.log('SNA notification opened:', action);
      });
    }

    const { receive } = await PushNotifications.checkPermissions();
    if (receive !== 'granted') {
      const permission = await PushNotifications.requestPermissions();
      if (permission.receive !== 'granted') return;
    }

    await PushNotifications.register();
  } catch (error) {
    console.error('SNA push initialization failed:', error);
  }
};

window.SNA_PUSH_STOP = async function(db, userId) {
  try {
    if (currentToken && db && userId) {
      const { error } = await db.from('sna_push_tokens')
        .delete()
        .eq('token', currentToken)
        .eq('user_id', userId);
      if (error) console.error('SNA token cleanup failed:', error.message);
    }
  } catch (error) {
    console.error('SNA push cleanup error:', error);
  } finally {
    activeDb = null;
    activeUserId = null;
    currentToken = null;
  }
};
