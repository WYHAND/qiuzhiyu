import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isDeepSeekWechatCallback } from '../src/auth-navigation.js';

test('only the official HTTPS WeChat callback is promoted from subframe to main view',()=>{
  assert.equal(isDeepSeekWechatCallback('https://chat.deepseek.com/api/v0/users/oauth/wechat/callback?code=test-only&state=test-only'),true);
  for(const url of ['http://chat.deepseek.com/api/v0/users/oauth/wechat/callback','https://chat.deepseek.com.evil.example/api/v0/users/oauth/wechat/callback','https://chat.deepseek.com/sign_in','https://example.com/callback','javascript:alert(1)'])assert.equal(isDeepSeekWechatCallback(url),false);
});
