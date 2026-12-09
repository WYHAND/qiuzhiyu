// Local prototype build. Release builds must use Theia's complete codec scan.
const path = require('node:path');
const { ApplicationPackageManager } = require('@theia/application-manager');
const manager = new ApplicationPackageManager({ projectPath: path.resolve(__dirname, '../apps/desktop') });
manager.prepareElectron = async function () {
  const ffmpeg = await import('@theia/ffmpeg');
  await ffmpeg.replaceFfmpeg();
  try { await ffmpeg.checkFfmpeg(); }
  catch (error) {
    if (error.code !== 'MODULE_NOT_FOUND') throw error;
    console.warn('本地开发构建：缺少编解码扫描原生组件，完整许可证/编解码发布检查尚未完成。');
  }
};
manager.build(['--mode=development'], { mode: 'development' }).catch(error => { console.error(error); process.exitCode = 1; });
