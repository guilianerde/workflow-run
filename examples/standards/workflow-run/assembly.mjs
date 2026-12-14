// 在项目自己的装配末尾注册规范，保留已有的流程、能力和独立入口。
export default function assemble(core, _api, { withStandards }) {
  return withStandards(core);
}
