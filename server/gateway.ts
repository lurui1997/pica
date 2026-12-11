import { createPicaServer } from './index';

createPicaServer().then((handle) => {
  console.log('');
  console.log(`  灵鹊 Pica 本地网关已启动：${handle.baseUrl}`);
  console.log(`  配置与密钥库目录：${handle.store.picaHome}`);
  console.log('  健康检查：' + handle.baseUrl + '/api/health');
  console.log('');
});
