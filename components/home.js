import {StatusBar} from 'expo-status-bar';
import {
  StyleSheet,
  Text,
  View,
  TouchableOpacity,
  Image,
  BackHandler,
  ToastAndroid,
  ScrollView,
  AppRegistry,
} from 'react-native';
import * as Font from 'expo-font';
import {lightTheme} from '../color';
import Person from './animations/person';

import {ColorSchemeContext} from '../App';
import {useContext, useEffect, useState, useRef} from 'react';
import {useFocusEffect} from '@react-navigation/native';
import {useRoute} from '@react-navigation/native';
import * as React from 'react';
import SmsAndroid from 'react-native-get-sms-android';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Geolocation from 'react-native-geolocation-service';
import notifee, {AndroidImportance, EventType} from '@notifee/react-native';
import mqttClient from './mqttClient';
import {describeDetectorState} from './mqttLogic';

export default function Home({navigation}) {
  const routesParams = useRoute();
  const [text, setText] = useState('');
  const [number, setNumber] = useState('');
  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  const [location, setLocation] = useState('');
  const removeNotifeeEvent = useRef();

  const timeoutRef = useRef(null);
  const [phNum, setPhNum] = useState([]);
  const intervalRef = useRef(null);
  let elapsedTime = 0;

  useFocusEffect(
    React.useCallback(() => {
      LoadUser();
      LoadContact();
      getLocation();
      const onBackPress = () => {
        if (routesParams.name === 'Home') {
          if (this.exitApp === undefined || !this.exitApp) {
            ToastAndroid.show(
              '한번 더 누르시면 앱을 종료합니다.',
              ToastAndroid.SHORT,
            );
            this.exitApp = true;

            this.timeout = setTimeout(
              () => {
                this.exitApp = false;
              },
              2000, // 2초
            );
          } else {
            clearTimeout(this.timeout);

            BackHandler.exitApp(); // 앱 종료
          }
          return true;
        } else {
          return false;
        }
      };

      BackHandler.addEventListener('hardwareBackPress', onBackPress);

      return () => {
        BackHandler.removeEventListener('hardwareBackPress', onBackPress);
      };
    }, [routesParams.name, text, name, number, address]),
  );

  const LoadContact = async () => {
    try {
      const contactData = await AsyncStorage.getItem('contact');
      let contact = contactData ? JSON.parse(contactData) : {};
      // 가져온 데이터를 JSON.parse를 통해 객체로 변환합니다. 데이터가 없으면 빈 객체를 생성합니다.
      if (Object.keys(contact).length === 0) {
        contact = contactReset;
      }
      console.log(contact);
      // userInfo 객체 안에 있는 name 속성에 name 상태 변수 값을 저장합니다.

      // phNum만 포함된 새로운 배열을 만듭니다.
      const phoneNumber = Object.values(contact).map((item) => item.phNum);
      setPhNum(phoneNumber);

      console.log(phNum);

    } catch (error) {
      console.log(error);
    }
  };

  const getLocation = () => {
    Geolocation.getCurrentPosition(
      position => {
        setLocation(position);
      },
      error => {
        // See error code charts below.
        console.log(error.code, error.message);
      },
      {enableHighAccuracy: true, timeout: 15000, maximumAge: 10000},
    );
  };

  // 감지기 상태 (공용 MQTT 연결에서 받음)
  const [detector, setDetector] = useState(
    () => mqttClient.getState().detector,
  );
  // 낙상 알림이 오면 항상 최신 렌더의 PushNotification을 부르기 위한 ref
  const fallHandlerRef = useRef(null);

  useEffect(() => {
    // MQTT 연결은 렌더마다가 아니라 화면이 처음 마운트될 때 한 번만 시작한다
    const removeFallHandler = mqttClient.setFallHandler(() => {
      if (fallHandlerRef.current) {
        fallHandlerRef.current();
      }
    });
    const unsubscribe = mqttClient.subscribe(state =>
      setDetector(state.detector),
    );
    mqttClient.start();
    return () => {
      removeFallHandler();
      unsubscribe();
    };
  }, []);

  async function PushNotification() {
    intervalRef.current = setInterval(() => {
      elapsedTime += 1;
    }, 1000);
    
    // 알림 채널 생성(안드로이드 전용)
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
        showTimestamp: true,
        showChronometer: true,
        timestamp: Date.now(), // 5 minutes
        importance: AndroidImportance.HIGH,
        pressAction: {
          id: 'emergency-alarm',
          mainComponent: 'emergency-alarm-noti',
        },
      },
    });

    timeoutRef.current = setTimeout(() => {
      sendSms();
    }, 10000);
  }

  const LoadUser = async () => {
    try {
      const userInfoData = await AsyncStorage.getItem('userInfoData');
      let userData = JSON.parse(userInfoData);

      const userSettingData = await AsyncStorage.getItem('userSettingData');
      let userSetting = JSON.parse(userSettingData);

      setText(userSetting.emergencyMessage);
      setName(userData.userInfo.name);
      setNumber(userData.userInfo.phNum);
      setAddress(userData.userInfo.Address);
    } catch (error) {
      console.log(error);
    }
  };

  useEffect(() => {
    const onNotifeeEvent = async ({type, detail}) => {
      if (type === EventType.PRESS) {
        // 'press' 이벤트 발생 시 EmergencyAlarm으로 이동
        if (detail.pressAction.id === 'emergency-alarm') {
          clearTimeout(timeoutRef.current);
          clearInterval(intervalRef.current);
          navigation.push('EmergencyAlarm', { elapsedTime: elapsedTime });
        }
        if (detail.pressAction.id === 'emergency-alarm-noti') {
          clearTimeout(timeoutRef.current);
          clearInterval(intervalRef.current); 
          navigation.push('EmergencyAlarm', { elapsedTime: elapsedTime });
        }
      }
    };
    notifee.onBackgroundEvent(onNotifeeEvent);
    notifee.onForegroundEvent(onNotifeeEvent);
  }, [navigation]);

  const colorScheme = useContext(ColorSchemeContext);

  const [loaded] = Font.useFonts({
    Malang: require('../assets/fonts/MalangmalangB.ttf'),
    PretendardExtraBold: require('../assets/fonts/Pretendard-ExtraBold.ttf'),
    PretendardSemiBold: require('../assets/fonts/Pretendard-SemiBold.ttf'),
    PretendardRegular: require('../assets/fonts/Pretendard-Regular.ttf'),
    PretendardMedium: require('../assets/fonts/Pretendard-Medium.ttf'),
    PretendardBold: require('../assets/fonts/Pretendard-Bold.ttf'),
  });

  if (!loaded) {
    return null;
  }

  const sendSms = async () => {

    let phoneNumbers = {
      "addressList": phNum,
    };

    console.log(JSON.stringify(phoneNumbers));

    SmsAndroid.autoSend(
      JSON.stringify(phoneNumbers),
      '[함께할게.]\n\n' +
        text +
        `\n\n현재 ${name} 님의 위치입니다. \n` +
        `https://www.google.com/maps/place/${location.coords.latitude},${location.coords.longitude}`,
      fail => {
        console.log('Failed with this error: ' + fail);
      },
      success => {
        ToastAndroid.show('메시지를 발송 완료하였어요.', ToastAndroid.SHORT);
        console.log('SMS sent successfully');
      }
    );
  };

  fallHandlerRef.current = PushNotification;

  const detectorText = describeDetectorState(detector.state, detector.reason);
  const detectorColor = DETECTOR_COLORS[detector.state] || '#9f9ea4';

  return (
    <ScrollView
      style={[
        styles.container,
        colorScheme === 'dark' ? styles.darkContainer : styles.lightContainer,
      ]}>
      <StatusBar style="auto" />

      <View style={styles.header}>
        <TouchableOpacity
          onPress={() => navigation.push('EmergencyAlarm', { elapsedTime: elapsedTime })}
          activeOpacity={0.8}>
          <Text
            style={[
              styles.mainLogoText,
              colorScheme === 'dark'
                ? styles.darkMainText
                : styles.lightMainText,
            ]}>
            함께할게.
          </Text>
        </TouchableOpacity>
      </View>

      <View
        style={[
          styles.section2,
          colorScheme === 'dark' ? styles.darkSectionBg : styles.lightSectionBg,
        ]}>
        <View
          style={styles.mainHeader}>
          <Text style={[
              styles.Text,
              colorScheme === 'dark'
                ? styles.darkMainText
                : styles.lightMainText,
            ]}>안녕하세요, {name}님!</Text>
          <Text style={[
              styles.subText2,
              colorScheme === 'dark'
                ? styles.darkSubText
                : styles.lightSubText,
            ]}>
            오늘도 함께해요!
          </Text>
        </View>
        <View style={{
          flexDirection: 'row', 
          alignItems: 'center',
          marginRight: 60, 
          paddingBottom: 30,
          justifyContent: 'center',
          alignItems: 'center',
          marginLeft: 0
          }}>
            <Person />
        </View>
      </View>


      <View
        style={[
          styles.section,
          colorScheme === 'dark' ? styles.darkSectionBg : styles.lightSectionBg,
        ]}>
        <TouchableOpacity
          onPress={() => navigation.push('SetDevice', {})}
          activeOpacity={0.6}
          style={[
            styles.mainButton,
            styles.detectorButton,
            colorScheme === 'dark'
              ? styles.darkContainer
              : styles.lightContainer,
          ]}>
          <View style={{flex: 1}}>
            <Text style={styles.subText}>낙상 감지기</Text>
            <Text
              style={[
                styles.Text,
                colorScheme === 'dark'
                  ? styles.darkMainText
                  : styles.lightMainText,
              ]}>
              {detectorText.title}
            </Text>
            <Text style={{...styles.subText, marginTop: 4}}>
              {detectorText.detail}
            </Text>
          </View>
          <View
            style={[styles.detectorDot, {backgroundColor: detectorColor}]}
          />
        </TouchableOpacity>
      </View>

      <View
        style={[
          styles.section,
          colorScheme === 'dark' ? styles.darkSectionBg : styles.lightSectionBg,
        ]}>
        <TouchableOpacity
          onPress={() => navigation.push('RegisterSaver')}
          activeOpacity={0.6}
          style={[
            styles.mainButton,
            colorScheme === 'dark'
              ? styles.darkContainer
              : styles.lightContainer,
          ]}>
          <Text style={styles.subText}>구호자</Text>
          <Text
            style={[
              styles.Text,
              colorScheme === 'dark'
                ? styles.darkMainText
                : styles.lightMainText,
            ]}>
            연락처 등록
          </Text>
          <Image
            style={styles.tinyImage}
            source={require('../assets/img/home/contact.png')}
          />
        </TouchableOpacity>

        <TouchableOpacity
          onPress={() => navigation.push('Contact')}
          activeOpacity={0.6}
          style={[
            styles.mainButton,
            colorScheme === 'dark'
              ? styles.darkContainer
              : styles.lightContainer,
          ]}>
          <Text style={styles.subText}>구호자</Text>
          <Text
            style={[
              styles.Text,
              colorScheme === 'dark'
                ? styles.darkMainText
                : styles.lightMainText,
            ]}>
            연락처 관리
          </Text>
          <Image
            style={{...styles.tinyImage, marginTop: 32}}
            source={require('../assets/img/home/contact_config.png')}
          />
        </TouchableOpacity>
      </View>

      <View
        style={[
          styles.section,
          colorScheme === 'dark' ? styles.darkSectionBg : styles.lightSectionBg,
        ]}>
        <TouchableOpacity
          activeOpacity={0.6}
          onPress={() => {
            ToastAndroid.show('현재 앱은 최신 버전입니다.', ToastAndroid.SHORT);
            PushNotification();
          }}
          style={[
            styles.mainButton,
            colorScheme === 'dark'
              ? styles.darkContainer
              : styles.lightContainer,
          ]}>
          <Text style={styles.subText}>최신 버전으로</Text>
          <Text
            style={[
              styles.Text,
              colorScheme === 'dark'
                ? styles.darkMainText
                : styles.lightMainText,
            ]}>
            업데이트
          </Text>
          <Image
            style={styles.tinyImage}
            source={require('../assets/img/home/update.png')}
          />
        </TouchableOpacity>

        <TouchableOpacity
          onPress={() => navigation.push('Setting', {})}
          activeOpacity={0.6}
          style={[
            styles.mainButton,
            colorScheme === 'dark'
              ? styles.darkContainer
              : styles.lightContainer,
          ]}>
          <Text style={styles.subText}>쉽고 빠른</Text>
          <Text
            style={[
              styles.Text,
              colorScheme === 'dark'
                ? styles.darkMainText
                : styles.lightMainText,
            ]}>
            환경설정
          </Text>
          <Image
            style={styles.tinyImage}
            source={require('../assets/img/home/setting.png')}
          />
        </TouchableOpacity>
      </View>

      <View
        style={[
          styles.section2,
          colorScheme === 'dark' ? styles.darkSectionBg : styles.lightSectionBg,
        ]}>
        <TouchableOpacity
          onPress={sendSms}
          activeOpacity={0.8}
          style={styles.mainTestButton}>
          <Text style={{...styles.Text2}}>테스트 문자 발송</Text>
          <Text style={{...styles.subText2}}>
            대표 구호자 연락처로 테스트 문자를 발송합니다.
          </Text>
        </TouchableOpacity>
      </View>

      <View
        style={[
          styles.footer,
          colorScheme === 'dark' ? styles.darkSectionBg : styles.lightSectionBg,
        ]}
      />
    </ScrollView>
  );
}

// 감지기 상태별 표시 색 (정상: 앱의 파란색, 이상: 주황, 중단: 빨강, 그 외: 회색)
const DETECTOR_COLORS = {
  online: '#3182f7',
  degraded: '#ff9f0a',
  offline: '#f04452',
  stale: '#f04452',
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  detectorButton: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  detectorDot: {
    width: 14,
    height: 14,
    borderRadius: 7,
    marginLeft: 10,
  },
  lightContainer: {
    backgroundColor: '#ffffff',
  },
  darkContainer: {
    backgroundColor: '#1f1d24',
  },

  header: {
    paddingHorizontal: 30,
    justifyContent: 'center',
    alignItems: 'center',
    flexDirection: 'row',
    marginTop: 40,
    marginBottom: 20,
  },

  section: {
    paddingTop: 20,
    paddingHorizontal: 20,
    flexDirection: 'row',
    justifyContent: 'flex-end',
  },
  section2: {
    paddingTop: 20,
    paddingHorizontal: 20,
    flexDirection: 'row',
    justifyContent: 'flex-end',
  },
  footer: {
    flex: 6.5,
    paddingHorizontal: 20,
    paddingTop: 250,
    flexDirection: 'row',
    justifyContent: 'flex-end',
  },
  lightSectionBg: {
    backgroundColor: '#f4f4f4',
  },
  darkSectionBg: {
    backgroundColor: '#101012',
  },

  tinyImage: {
    width: 40,
    height: 40,
    marginTop: 30,
  },

  mainButton: {
    borderRadius: 20,
    marginHorizontal: 10,
    padding: 22,
    paddingTop: 20,
    fontFamily: 'PretendardSemiBold',
    backgroundColor: lightTheme.bgColor,
    flex: 2,
  },

  mainTestButton: {
    borderRadius: 20,
    marginHorizontal: 10,
    padding: 22,
    fontFamily: 'PretendardSemiBold',
    backgroundColor: '#5081F3',
    flex: 2,
    justifyContent: 'center',
  },

  mainHeader: {
    paddingVertical: 10,
    paddingHorizontal: 22,
    fontFamily: 'PretendardSemiBold',
    flex: 2,
    justifyContent: 'center',
  },

  Text: {
    fontFamily: 'PretendardSemiBold',
    fontSize: 18,
    letterSpacing: -0.4,
    paddingTop: 2,
  },
  Text2: {
    fontFamily: 'PretendardSemiBold',
    fontSize: 18,
    letterSpacing: -0.4,
    paddingTop: 2,
    color: '#ffffff',
  },
  lightMainText: {
    color: '#343d4c',
  },
  darkMainText: {
    color: '#ffffff',
  },

  subText: {
    fontFamily: 'PretendardMedium',
    fontSize: 13,
    color: lightTheme.subTextColor,
    letterSpacing: -0.4,
    paddingBottom: 2,
  },
  subText2: {
    fontFamily: 'PretendardMedium',
    fontSize: 13,
    color: '#ffffff',
    letterSpacing: -0.3,
    paddingBottom: 2,
    marginTop: 5,
  },

  mainLogoText: {
    fontFamily: 'Malang',
    fontSize: 25,
    letterSpacing: -1,
  },
  lightSubText: {
    color: '#343d4c',
  },
  darkSubText: {
    color: '#9d9ca2',
  },

  Icon: {
    justifyContent: 'space-between',
    flexDirection: 'column-reverse',
  },
});
