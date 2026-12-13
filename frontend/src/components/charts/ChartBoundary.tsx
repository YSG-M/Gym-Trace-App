import { Component, type ReactNode } from 'react';
import styles from './Charts.module.css';

/** A chart that throws never takes the page (or training) down: the data table below still works. */
export class ChartBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (this.state.failed) return <p className={styles.fallback}>图表无法显示，可查看下方数据表。</p>;
    return this.props.children;
  }
}
