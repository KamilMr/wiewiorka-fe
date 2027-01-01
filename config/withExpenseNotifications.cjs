const { withSettingsGradle } = require('expo/config-plugins');

const begin = '// @generated begin expense-notifications projects';
const end = '// @generated end expense-notifications projects';
const projects = `${begin}
include ':expense-notifications-core', ':expense-notifications-android'
project(':expense-notifications-core').projectDir = new File(rootDir, '../modules/expense-notifications')
project(':expense-notifications-android').projectDir = new File(rootDir, '../modules/expense-notifications/platform-android')
${end}`;

module.exports = function withExpenseNotifications(config) {
  return withSettingsGradle(config, (config) => {
    const settings = config.modResults;
    if (settings.language !== 'groovy') {
      throw new Error('Expense notifications require Groovy settings.gradle');
    }

    const start = settings.contents.indexOf(begin);
    const finish = settings.contents.indexOf(end);
    if (start === -1 && finish === -1) {
      settings.contents = `${settings.contents.trimEnd()}\n\n${projects}\n`;
    } else if (start >= 0 && finish > start) {
      settings.contents = `${settings.contents.slice(0, start)}${projects}${settings.contents.slice(finish + end.length)}`;
    } else {
      throw new Error('Malformed expense-notifications block in settings.gradle');
    }
    return config;
  });
};
