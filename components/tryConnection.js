import {StatusBar} from 'expo-status-bar';
import {
  StyleSheet,
  Text,
  View,
  TouchableOpacity,
  TouchableWithoutFeedback,
  Keyboard,
  BackHandler,
} from 'react-native';
import * as Font from 'expo-font';
import {ColorSchemeContext} from '../App';
import {useContext, useState, useEffect} from 'react';
import {useRoute} from '@react-navigation/native';
import {useFocusEffect} from '@react-navigation/native';
import WaitConnect from './animations/waitConnect';
import * as React from 'react';
import mqttClient from './mqttClient';
import {isValidDeviceId} from './mqttLogic';

const CONNECT_TIMEOUT_MS = 15000;

export default function TryConnection({navigation}) {
  const colorScheme = useContext(ColorSchemeContext);
  const routesParams = useRoute();
  let isCompleteReg = false;

  useFocusEffect(
    React.useCallback(() => {
      const onBackPress = () => {
        if (routesParams.name === 'TryConnection') {
          return true;
        } else {
          return false;
        }
      };

      // 공용 MQTT 연결을 시작하고, 연결되면 성공 / 시간 안에 안 되면 실패 화면으로 이동
      let cancelled = false;
      const timers = [];
      const go = screen => {
        if (!cancelled) {
          navigation.push(screen);
        }
      };
      (async () => {
        const settings = await mqttClient.loadSettings();
        if (cancelled) {
          return;
        }
        if (!isValidDeviceId(settings.deviceId)) {
          // 감지기 ID가 없으면 먼저 설정 화면으로
          navigation.replace('SetDevice', {next: 'TryConnection'});
          return;
        }
        mqttClient.start();
        const ok = await mqttClient.waitForConnection(CONNECT_TIMEOUT_MS);
        // 기존처럼 연결 화면을 잠시 보여준 뒤 이동
        timers.push(
          setTimeout(() => go(ok ? 'ConnectSuccess' : 'ConnectFail'), 5000),
        );
      })().catch(err => {
        console.log(err);
        timers.push(setTimeout(() => go('ConnectFail'), 5000));
      });

      BackHandler.addEventListener('hardwareBackPress', onBackPress);

      return () => {
        cancelled = true;
        timers.forEach(clearTimeout);
        BackHandler.removeEventListener('hardwareBackPress', onBackPress);
      };
    }, [routesParams.name, navigation]),
  );

  const [loaded] = Font.useFonts({
    PretendardExtraBold: require('../assets/fonts/Pretendard-ExtraBold.ttf'),
    PretendardSemiBold: require('../assets/fonts/Pretendard-SemiBold.ttf'),
    PretendardRegular: require('../assets/fonts/Pretendard-Regular.ttf'),
    PretendardMedium: require('../assets/fonts/Pretendard-Medium.ttf'),
    PretendardBold: require('../assets/fonts/Pretendard-Bold.ttf'),
  });

  if (!loaded) {
    return null;
  }

  return (
    <TouchableWithoutFeedback onPress={Keyboard.dismiss}>
      <View
        style={[
          styles.container,
          colorScheme === 'dark' ? styles.darkContainer : styles.lightContainer,
        ]}>
        <StatusBar style="auto" />

        <View style={{...styles.section2, marginTop: 100}}>
          <WaitConnect/>
          <Text
            style={[
              {...styles.boldText, fontSize: 23, marginBottom: 5, marginTop: 50},
              colorScheme === 'dark'
                ? styles.darkMainText
                : styles.lightMainText,
            ]}>
            기기와 연결하는 중이에요
          </Text>
          <Text
            style={[
              {...styles.boldText, fontSize: 23},
              colorScheme === 'dark'
                ? styles.darkMainText
                : styles.lightMainText,
            ]}>
            잠시만 기다려주세요
          </Text>
          <Text
            style={[
              {...styles.subText, fontSize: 15, marginTop: 15},
              colorScheme === 'dark' ? styles.darkSubText : styles.lightSubText,
            ]}>
            조금 시간이 걸릴 수 있어요
          </Text>
        </View>
      </View>
    </TouchableWithoutFeedback>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'column',
    flex: 1,
    backgroundColor: '#fff',
  },
  FocusFont: {
    fontFamily: 'PretendardRegular',
    color: '#0090ff',
    letterSpacing: -0.2,
    paddingBottom: 2,
    fontSize: 13,
    marginLeft: 5,
    marginRight: 10,
    marginTop: 30,
  },
  BlurFont: {
    fontFamily: 'PretendardRegular',
    color: '#6a7684',
    letterSpacing: -0.2,
    paddingBottom: 2,
    fontSize: 13,
    marginLeft: 5,
    marginRight: 10,
    marginTop: 30,
  },
  inputOnFocus: {
    fontFamily: 'PretendardRegular',
    fontSize: 21,
    borderBottomColor: '#0090ff',
    borderBottomWidth: 2,
    height: 42,
    marginHorizontal: 5,
  },
  inputOnBlur: {
    fontFamily: 'PretendardRegular',
    fontSize: 21,
    borderBottomColor: '#b6b6c0',
    borderBottomWidth: 1,
    height: 42,
    marginHorizontal: 5,
  },
  button: {
    padding: 18,
    marginBottom: 20,
    backgroundColor: '#3182f7',
    borderRadius: 15,
    marginTop: 30,
    alignItems: 'center',
    justifyContent: 'center',
  },
  header: {
    backgroundColor: 'fff',
    paddingHorizontal: 20,
    alignItems: 'center',
    flexDirection: 'row',
    marginTop: 45,
  },
  Profile: {
    backgroundColor: 'fff',
    paddingHorizontal: 20,
    alignItems: 'center',
    flexDirection: 'row',
    marginTop: 15,
    marginBottom: 10,
  },
  section: {
    paddingVertical: 8,
    marginHorizontal: 20,
    borderRadius: 15,
  },
  section2: {
    flex: 1,
    alignContent: 'center',
    alignItems: 'center',
    marginTop: 15,
    paddingVertical: 8,
    marginHorizontal: 20,
    borderRadius: 15,
  },
  Text: {
    fontFamily: 'PretendardMedium',
    fontSize: 23,
    letterSpacing: -0.4,
    marginLeft: 10,
    color: '#6a7684',
  },
  boldText: {
    fontFamily: 'PretendardBold',
    fontSize: 17,
    letterSpacing: -0.4,
    paddingTop: 2,
    color: '#343d4c',
  },
  subText: {
    fontFamily: 'PretendardRegular',
    fontSize: 10,
    color: '#6a7684',
    letterSpacing: -0.2,
    paddingBottom: 2,
  },

  lightContainer: {
    backgroundColor: '#ffffff',
  },
  darkContainer: {
    backgroundColor: '#1f1d24',
  },
  lightSectionBg: {
    backgroundColor: '#f4f4f4',
  },
  darkSectionBg: {
    backgroundColor: '#101012',
  },
  lightBtn: {
    backgroundColor: '#f1f3f8',
  },
  darkBtn: {
    backgroundColor: '#2c2c34',
  },
  lightMainText: {
    color: '#343d4c',
  },
  darkMainText: {
    color: '#ffffff',
  },
  lightSubText: {
    color: '#343d4c',
  },
  darkSubText: {
    color: '#c3c3c4',
  },
  lightTextInput: {
    color: '#000000',
  },
  darkTextInput: {
    color: '#ffffff',
  },
});