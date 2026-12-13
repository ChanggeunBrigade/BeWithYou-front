/**
 * @format
 */

import {AppRegistry} from 'react-native';
import App from './App';
import notifee, {EventType} from '@notifee/react-native';
import {name as appName} from './app.json';
import EmergencyAlarmNoti from './components/EmergencyAlarmNoti';
import {DeviceEventEmitter} from 'react-native';
// 헤드리스 태스크 등록 + 화면이 없을 때 쓸 기본 낙상 알림 핸들러 등록
import './components/mqttBackgroundTask';

DeviceEventEmitter.addListener('mqttBackgroundTask', () => {});

notifee.onForegroundEvent(async ({type, detail}) => {
  const {notification, pressAction} = detail;

  if (type === EventType.ACTION_PRESS && pressAction.id === 'emergency-alarm') {
    // Update external API
    AppRegistry.registerComponent('emergency-alarm', () => EmergencyAlarmNoti);

    // Remove the notification
    await notifee.cancelNotification(notification.id);
  }
});

notifee.onBackgroundEvent(async ({type, detail}) => {
  const {notification, pressAction} = detail;

  if (type === EventType.ACTION_PRESS && pressAction.id === 'emergency-alarm') {
    // Update external API
    AppRegistry.registerComponent('emergency-alarm', () => EmergencyAlarmNoti);

    // Remove the notification
    await notifee.cancelNotification(notification.id);
  }
});

AppRegistry.registerComponent(appName, () => App);
