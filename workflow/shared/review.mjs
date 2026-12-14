import { T, hostTask } from './modules.mjs';

// 独立清单检查与开发过程的审查共用审查要求及结果端口。开发流程另行核对验证证据。
export function reviewTask(inputs, prompt) {
  return hostTask('code.review', inputs, 'review', T.review, prompt +
    ' 只报有实际后果的问题，引用文件、行号和触发条件。返回两个字符串数组，blockers 列影响交付的问题，notes 写审查依据、未覆盖和未验证项。');
}
