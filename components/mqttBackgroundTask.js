import {AppRegistry} from 'react-native';
import notifee, {AndroidImportance} from '@notifee/react-native';
import mqttClient from './mqttClient';

// 화면(home)이 떠 있지 않을 때 유효한 낙상 알림을 받으면 띄우는 긴급 알림
async function showEmergencyNotification() {
  const channelId = await notifee.createChannel({
    id: 'sound',
    name: 'Emergency Notifications',
    sound: 'siren',
    importance: AndroidImportance.HIGH,
  });

  // 알림 표시
  await notifee.displayNotification({
    title: '긴급 상황이 발생했어요!',
    body: '괜찮으신가요? 60초 이후에 긴급메시지가 발송됩니다.',
    android: {
      channelId,
      sound: 'siren',
      showChronometer: true,
      chronometerDirection: 'down',
      timestamp: Date.now() + 60000, // 5 minutes
      importance: AndroidImportance.HIGH,
      pressAction: {
        id: 'emergency-alarm',
        mainComponent: 'emergency-alarm-noti',
      },
    },
  });
}

mqttClient.setDefaultFallHandler(showEmergencyNotification);

const mqttBackgroundTask = async () => {
  try {
    await mqttClient.start();
  } catch (err) {
    console.log(err);
  }
};

AppRegistry.registerHeadlessTask(
  'mqttBackgroundTask',
  () => mqttBackgroundTask,
);

export default mqttBackgroundTask;
