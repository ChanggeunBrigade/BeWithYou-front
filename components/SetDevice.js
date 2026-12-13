import {StatusBar} from 'expo-status-bar';
import {
  StyleSheet,
  Text,
  View,
  TouchableOpacity,
  TextInput,
  Switch,
  ScrollView,
  ToastAndroid,
} from 'react-native';
import * as Font from 'expo-font';
import * as React from 'react';
import {useState, useEffect, useContext} from 'react';
import {Ionicons} from '@expo/vector-icons';
import {useRoute} from '@react-navigation/native';
import {ColorSchemeContext} from '../App';
import mqttClient from './mqttClient';
import {validateSettings} from './mqttLogic';

// 감지기 ID와 알림 서버(MQTT 브로커) 접속 정보를 설정하는 화면
export default function SetDevice({navigation}) {
  const colorScheme = useContext(ColorSchemeContext);
  const route = useRoute();
  const next = route.params ? route.params.next : undefined;

  const [form, setForm] = useState(null);
  const [focus, setFocus] = useState('');
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    mqttClient
      .loadSettings()
      .then(settings => setForm({...settings, port: String(settings.port)}));
  }, []);

  const [loaded] = Font.useFonts({
    PretendardExtraBold: require('../assets/fonts/Pretendard-ExtraBold.ttf'),
    PretendardSemiBold: require('../assets/fonts/Pretendard-SemiBold.ttf'),
    PretendardRegular: require('../assets/fonts/Pretendard-Regular.ttf'),
    PretendardMedium: require('../assets/fonts/Pretendard-Medium.ttf'),
    PretendardBold: require('../assets/fonts/Pretendard-Bold.ttf'),
  });

  if (!loaded || !form) {
    return null;
  }

  const update = (key, value) => setForm({...form, [key]: value});

  const save = async () => {
    const candidate = {
      ...form,
      deviceId: form.deviceId.trim(),
      host: form.host.trim(),
      username: form.username.trim(),
      port: parseInt(form.port, 10),
    };
    const result = validateSettings(candidate);
    setErrors(result.errors);
    if (!result.ok) {
      return;
    }
    setSaving(true);
    try {
      await mqttClient.saveSettings(candidate);
      ToastAndroid.show('감지기 연결 설정을 저장했어요.', ToastAndroid.SHORT);
      if (next) {
        navigation.replace(next);
      } else {
        navigation.pop();
      }
    } catch (error) {
      console.log(error);
      ToastAndroid.show('설정을 저장하지 못했어요.', ToastAndroid.SHORT);
      setSaving(false);
    }
  };

  const textColor =
    colorScheme === 'dark' ? styles.darkTextInput : styles.lightTextInput;

  const renderInput = (key, label, props = {}) => (
    <View key={key}>
      <Text
        style={
          focus === key
            ? styles.FocusFont
            : [
                styles.BlurFont,
                colorScheme === 'dark'
                  ? styles.darkSubText
                  : styles.lightSubText,
              ]
        }>
        {label}
      </Text>
      <TextInput
        value={form[key]}
        onChangeText={value => update(key, value)}
        autoCapitalize="none"
        autoCorrect={false}
        style={[
          focus === key ? styles.inputOnFocus : styles.inputOnBlur,
          textColor,
        ]}
        onFocus={() => setFocus(key)}
        onBlur={() => setFocus('')}
        {...props}
      />
      {errors[key] ? <Text style={styles.errorText}>{errors[key]}</Text> : null}
    </View>
  );

  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      style={[
        styles.container,
        colorScheme === 'dark' ? styles.darkContainer : styles.lightContainer,
      ]}>
      <StatusBar style="auto" />

      <TouchableOpacity onPress={() => navigation.pop()} style={styles.header}>
        <Ionicons
          name="arrow-back-outline"
          size={27}
          style={[
            colorScheme === 'dark' ? styles.darkMainText : styles.lightMainText,
          ]}
        />
      </TouchableOpacity>

      <View style={styles.section}>
        <Text
          style={[
            {...styles.boldText, fontSize: 23, marginTop: 20},
            colorScheme === 'dark' ? styles.darkMainText : styles.lightMainText,
          ]}>
          연결할 낙상 감지기의
        </Text>
        <Text
          style={[
            {...styles.boldText, fontSize: 23, marginTop: 5, marginBottom: 10},
            colorScheme === 'dark' ? styles.darkMainText : styles.lightMainText,
          ]}>
          정보를 입력해주세요
        </Text>
        <Text
          style={[
            styles.subText,
            colorScheme === 'dark' ? styles.darkSubText : styles.lightSubText,
          ]}>
          감지기 ID는 감지기에 설정된 DEVICE_ID와 같아야 해요
        </Text>

        {renderInput('deviceId', '감지기 ID')}
        {renderInput('host', '서버 주소', {keyboardType: 'url'})}
        {renderInput('port', '포트', {keyboardType: 'number-pad'})}

        <View style={styles.switchRow}>
          <Text
            style={[
              {...styles.boldText, fontSize: 17},
              colorScheme === 'dark'
                ? styles.darkMainText
                : styles.lightMainText,
            ]}>
            보안 연결 (TLS)
          </Text>
          <Switch
            trackColor={{false: '#767577', true: '#81b0ff'}}
            thumbColor={form.tls ? '#0060ff' : '#f4f3f4'}
            onValueChange={value => update('tls', value)}
            value={form.tls}
          />
        </View>

        {renderInput('username', '사용자 이름')}
        {renderInput('password', '비밀번호', {secureTextEntry: true})}

        <TouchableOpacity
          disabled={saving}
          onPress={save}
          activeOpacity={0.8}
          style={{...styles.button, marginHorizontal: 0, marginTop: 50}}>
          <Text
            style={{
              color: '#fff',
              fontFamily: 'PretendardMedium',
              fontSize: 18,
            }}>
            설정 완료
          </Text>
        </TouchableOpacity>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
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
    marginLeft: 2,
    paddingVertical: 10,
  },
  inputOnBlur: {
    fontFamily: 'PretendardRegular',
    fontSize: 21,
    borderBottomColor: '#b6b6c0',
    borderBottomWidth: 1,
    marginLeft: 2,
    paddingVertical: 10,
  },
  errorText: {
    fontFamily: 'PretendardRegular',
    color: '#f04452',
    fontSize: 12,
    marginLeft: 5,
    marginTop: 5,
  },
  switchRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 30,
  },
  button: {
    padding: 18,
    marginBottom: 20,
    backgroundColor: '#3182f7',
    borderRadius: 15,
    marginHorizontal: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  header: {
    paddingHorizontal: 20,
    alignItems: 'center',
    flexDirection: 'row',
    marginTop: 45,
    marginBottom: 0,
    minHeight: 27,
  },
  section: {
    flex: 1,
    paddingVertical: 8,
    marginHorizontal: 20,
    marginBottom: 40,
  },
  boldText: {
    fontFamily: 'PretendardBold',
    fontSize: 17,
    letterSpacing: -0.4,
    paddingTop: 2,
    marginLeft: 5,
    color: '#343d4c',
  },
  subText: {
    fontFamily: 'PretendardRegular',
    fontSize: 13,
    color: '#6a7684',
    letterSpacing: -0.2,
    marginLeft: 5,
  },
  lightContainer: {
    backgroundColor: '#ffffff',
  },
  darkContainer: {
    backgroundColor: '#1f1d24',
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
