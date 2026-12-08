/**
 * @/features/agent-panel — 에이전트 작업 패널: 터미널(실행 로그) /
 * 브라우저(샌드박스 브라우저 화면) / 파일 변경(바뀐 파일 목록 + 변경 요약).
 * 셸(`features/manus-shell`)에는 `AgentWorkPanelContent`를 붙인다.
 */
export { AgentWorkPanel, AgentWorkPanelContent, type AgentWorkPanelProps, type AgentWorkPanelTab } from './agent-work-panel';
export { AgentBrowserTab } from './browser-tab';
export { AgentFileChangesTab } from './files-tab';
export { AgentTerminalLog } from './terminal-log';
