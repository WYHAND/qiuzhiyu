import { ContainerModule } from 'inversify';
import { ElectronConnectionHandler } from '@theia/core/lib/electron-main/messaging/electron-connection-handler.js';
import { RpcConnectionHandler } from '@theia/core/lib/common/messaging/proxy-factory.js';
import { LearningService } from './learning-service.js';

export default new ContainerModule(bind => {
  bind(ElectronConnectionHandler).toDynamicValue(() => new RpcConnectionHandler('/qiuzhiyu/learning', proxy => {
    console.info('[求知玉] 建立学习服务 IPC 通道');
    const service = new LearningService(proxy);
    proxy.onDidCloseConnection(() => service.dispose());
    return service;
  })).inSingletonScope();
});
