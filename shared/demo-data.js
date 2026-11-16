/* 方案 A 的演示数据；日期以打开当天为锚点，保证“今天”始终有内容。 */
(function () {
  const pad = (n) => String(n).padStart(2, '0');
  const today = new Date();
  const base = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const add = (n) => {
    const d = new Date(base);
    d.setDate(d.getDate() + n);
    return d;
  };
  const key = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const day = (n, time) => `${key(add(n))}${time ? `T${time}` : ''}`;

  window.PM_DATA = {
    meta: {
      today: key(base),
      weekday: ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][base.getDay()]
    },
    projects: [
      {
        id: 'p1', name: '双十一返场作战', code: 'CAMPAIGN', tone: 'blue',
        owner: '林乔', team: '营销中台', start: day(-12), end: day(8),
        desc: '返场主会场、利益点与全量灰度，按小时推进。'
      },
      {
        id: 'p2', name: '会员增长 2.0', code: 'GROWTH', tone: 'orange',
        owner: '周野', team: '用户增长', start: day(-5), end: day(16),
        desc: '积分膨胀、站内信触达与 A/B 实验闭环。'
      },
      {
        id: 'p3', name: '商家后台重构', code: 'PLATFORM', tone: 'aqua',
        owner: '陈默', team: '商家平台', start: day(-3), end: day(25),
        desc: '商品与订单模块的信息架构重做，分阶段灰度。'
      },
      {
        id: 'p4', name: '内容中台迁移', code: 'CONTENT', tone: 'violet',
        owner: '苏禾', team: '内容技术', start: day(-18), end: day(2),
        desc: '历史内容导出、富文本兼容与旧服务下线。'
      }
    ],
    todos: [
      { id: 't01', projectId: 'p1', title: '主 KV 三版比稿', start: day(-12), end: day(-8), done: true, progress: 100, assignee: '阿哲', priority: 'high' },
      { id: 't02', projectId: 'p1', title: '会场楼层搭建', start: day(-7), end: day(-2), done: true, progress: 100, assignee: '小满', priority: 'high' },
      { id: 't03', projectId: 'p1', title: '返场利益点确认', start: day(0, '09:30'), end: day(0, '11:00'), done: true, progress: 100, assignee: '林乔', priority: 'high' },
      { id: 't04', projectId: 'p1', title: '主会场联调', start: day(0, '11:30'), end: day(0, '15:00'), done: false, progress: 62, assignee: '小满', priority: 'high' },
      { id: 't05', projectId: 'p1', title: '返场素材终审', start: day(0, '16:00'), end: day(0, '18:00'), done: false, progress: 15, assignee: '阿哲', priority: 'medium' },
      { id: 't06', projectId: 'p1', title: '全量灰度发布', start: day(1), end: day(2), done: false, progress: 0, assignee: '林乔', priority: 'high' },
      { id: 't07', projectId: 'p1', title: '复盘数据看板', start: day(5), end: day(7), done: false, progress: 0, assignee: '数据组', priority: 'low' },

      { id: 't08', projectId: 'p2', title: '会员权益盘点', start: day(-5), end: day(-3), done: true, progress: 100, assignee: '周野', priority: 'medium' },
      { id: 't09', projectId: 'p2', title: '积分膨胀规则评审', start: day(0, '10:00'), end: day(0, '12:00'), done: true, progress: 100, assignee: '周野', priority: 'high' },
      { id: 't10', projectId: 'p2', title: '增长实验埋点', start: day(0, '14:00'), end: day(0, '17:30'), done: false, progress: 48, assignee: '阿策', priority: 'high' },
      { id: 't11', projectId: 'p2', title: '站内信触达配置', start: day(2), end: day(4), done: false, progress: 0, assignee: '小鹿', priority: 'medium' },
      { id: 't12', projectId: 'p2', title: 'A/B 实验首轮复盘', start: day(8), end: day(9), done: false, progress: 0, assignee: '数据组', priority: 'medium' },

      { id: 't13', projectId: 'p3', title: '旧后台接口梳理', start: day(0, '13:30'), end: day(0, '16:00'), done: false, progress: 35, assignee: '陈默', priority: 'medium' },
      { id: 't14', projectId: 'p3', title: '商品模块信息架构', start: day(3), end: day(6), done: false, progress: 0, assignee: '陈默', priority: 'high' },
      { id: 't15', projectId: 'p3', title: '订单列表原型', start: day(7), end: day(11), done: false, progress: 0, assignee: '设计组', priority: 'medium' },
      { id: 't16', projectId: 'p3', title: '灰度迁移方案', start: day(18), end: day(22), done: false, progress: 0, assignee: '陈默', priority: 'low' },

      { id: 't17', projectId: 'p4', title: '历史内容全量导出', start: day(-18), end: day(-10), done: true, progress: 100, assignee: '苏禾', priority: 'high' },
      { id: 't18', projectId: 'p4', title: '富文本兼容层', start: day(0, '09:00'), end: day(0, '10:30'), done: true, progress: 100, assignee: '阿宽', priority: 'high' },
      { id: 't19', projectId: 'p4', title: '双端联调', start: day(0, '15:30'), end: day(0, '18:30'), done: false, progress: 20, assignee: '苏禾', priority: 'high' },
      { id: 't20', projectId: 'p4', title: '旧服务下线', start: day(1), end: day(2), done: false, progress: 0, assignee: '阿宽', priority: 'medium' }
    ]
  };
})();
