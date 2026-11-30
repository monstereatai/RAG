import { useEffect, useRef, useState, type FormEvent } from 'react';
import { followGroupMessages, requestCollaboration } from '../api';
import OwnedProjectResources from './OwnedProjectResources';
import ProjectAnalytics from './ProjectAnalytics';
import ProjectOperations, { type OperationsTarget } from './ProjectOperations';
import ProjectEcommerce from './ProjectEcommerce';
import { commerceMetricsLink, commerceReceiptLink } from './commerceLinks';
import { operationsLink, type OperationsRoute } from './operationsLinks';
import './CollaborationPage.css';

const types = {
  groups: { enterprise: '企业总群', department: '部门群', project: '项目群', temporary: '临时群' },
  projects: { production: '产研', ecommerce: '电商运营', analytics: '数据分析', operations: '智能运维' },
};

type Section = keyof typeof types;
type Resource = { id: string; name: string; type: string; status: 'active' | 'archived' };
type Page<T> = { items: T[]; nextCursor: string | null };
type Member = { id: string; userId?: string; memberId?: string; memberType?: string; role: 'owner' | 'admin' | 'member' };
type Mention = { userId: string; start: number; end: number };
type Message = { id: string; sequence: string; content: string; senderId: string; createdAt: string; mentions: Mention[]; replyToMessageId: string | null; projectId: string | null };
type LinkedGroup = { id: string; resourceId: string };
type Employee = { id: string; username: string };

const title = { groups: '工作群', projects: '项目空间' };
const roleLabel = { owner: '所有者', admin: '管理员', member: '成员' };
const messageOf = (error: unknown) => error instanceof Error ? error.message : '操作失败，请重试';

export default function CollaborationPage({ userId, operationsRoute }: { userId: string; operationsRoute?: OperationsRoute }) {
  const [section, setSection] = useState<Section>(operationsRoute ? 'projects' : 'groups');
  const [resources, setResources] = useState<Page<Resource> | null>(null);
  const [selection, setSelection] = useState<Resource | null>(null);
  const [draftSearch, setDraftSearch] = useState('');
  const [query, setQuery] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const [projectOrigin, setProjectOrigin] = useState<Resource>();
  const [operationsTarget, setOperationsTarget] = useState<OperationsTarget>();
  const routeRequest = useRef<AbortController>();

  useEffect(() => {
    if (!operationsRoute) return;
    const controller = new AbortController();
    routeRequest.current = controller;
    void requestCollaboration<Resource>(`projects/${encodeURIComponent(operationsRoute.projectId)}`, { signal: controller.signal })
      .then((project) => {
        if (controller.signal.aborted) return;
        if (project.type !== 'operations') throw new Error('找不到该运维项目。');
        setSelection((selection) => selection ?? project);
        setOperationsTarget(operationsRoute);
      }).catch((failure: unknown) => {
        if (!controller.signal.aborted) setError(messageOf(failure));
      });
    return () => controller.abort();
  }, [operationsRoute]);

  useEffect(() => {
    const controller = new AbortController();
    void requestCollaboration<Page<Resource>>(section, { params: { q: query }, signal: controller.signal })
      .then((page) => {
        if (!controller.signal.aborted) setResources(page);
      })
      .catch((failure: unknown) => {
        if (!controller.signal.aborted) setError(messageOf(failure));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [section, query, revision]);

  function switchSection(next: Section, resource: Resource | null = null) {
    if (next === section || working) return;
    routeRequest.current?.abort();
    setOperationsTarget(undefined);
    setSelection(resource);
    setResources(null);
    setCreateOpen(false);
    setError('');
    setQuery('');
    setDraftSearch('');
    setLoading(true);
    setSection(next);
  }

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    setWorking(true);
    setError('');
    try {
      const next = await requestCollaboration<Resource>(section, {
        method: 'POST',
        data: { name: fields.get('name'), type: fields.get('type') },
      });
      setSelection(next);
      setCreateOpen(false);
      setRevision((value) => value + 1);
    } catch (failure) {
      setError(messageOf(failure));
    } finally {
      setWorking(false);
    }
  }

  async function more() {
    if (!resources?.nextCursor) return;
    setWorking(true);
    setError('');
    try {
      const page = await requestCollaboration<Page<Resource>>(section, {
        params: { cursor: resources.nextCursor, q: query },
      });
      setResources({ items: [...resources.items, ...page.items], nextCursor: page.nextCursor });
    } catch (failure) {
      setError(messageOf(failure));
    } finally {
      setWorking(false);
    }
  }

  return (
    <section className="collaboration-page" aria-label="企业协作">
      <aside className="collaboration-sidebar">
        <div className="collaboration-sections" aria-label="协作栏目">
          {(['groups', 'projects'] as const).map((value) => (
            <button key={value} type="button" aria-pressed={section === value} disabled={working} onClick={() => {
              if (section === value) return;
              setProjectOrigin(undefined);
              switchSection(value);
            }}>
              {title[value]}
            </button>
          ))}
        </div>
        <div className="collaboration-panel-heading">
          <h2>{title[section]}</h2>
          <button type="button" disabled={working} onClick={() => setCreateOpen(!createOpen)}>
            {createOpen ? '取消新建' : '新建'}
          </button>
        </div>
        {createOpen && (
          <form className="collaboration-form" onSubmit={(event) => void create(event)}>
            <label>名称<input name="name" required maxLength={160} /></label>
            <label>类型<select name="type" defaultValue={section === 'groups' ? 'temporary' : 'production'}>
              {Object.entries(types[section]).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select></label>
            <button className="collaboration-primary" disabled={working} type="submit">创建{title[section]}</button>
          </form>
        )}
        <form className="collaboration-search" onSubmit={(event) => {
          event.preventDefault();
          setError('');
          setLoading(true);
          setQuery(draftSearch.trim());
          setRevision((value) => value + 1);
        }}>
          <input aria-label={`搜索${title[section]}`} placeholder={`搜索${title[section]}`} maxLength={160} value={draftSearch} onChange={(event) => setDraftSearch(event.target.value)} />
          <button type="submit" disabled={working}>搜索</button>
        </form>
        {error && <p className="collaboration-error" role="alert">{error}</p>}
        {loading ? <p role="status">加载中…</p> : resources?.items.length ? (
          <ul className="collaboration-resource-list">
            {resources.items.map((item) => (
              <li key={item.id}>
                <button type="button" aria-pressed={selection?.id === item.id} onClick={() => { routeRequest.current?.abort(); setOperationsTarget(undefined); setSelection(item); }}>
                  <span>{item.name}</span>
                  {item.status === 'archived' && <small>已归档</small>}
                </button>
              </li>
            ))}
          </ul>
        ) : <p className="collaboration-empty">暂无匹配的{title[section]}</p>}
        {!loading && resources?.nextCursor && <button type="button" disabled={working} onClick={() => void more()}>加载更多</button>}
      </aside>

      {selection ? (
        <ResourcePanel
          key={section + ':' + selection.id}
          section={section}
          resource={selection}
          userId={userId}
          operationsTarget={section === 'projects' && selection.id === operationsRoute?.projectId ? operationsTarget : undefined}
          backToGroup={section === 'projects' && projectOrigin ? {
            name: projectOrigin.name,
            onBack: () => {
              switchSection('groups', projectOrigin);
              setProjectOrigin(undefined);
            },
          } : undefined}
          onOpenProject={(project) => {
            if (working) return;
            setProjectOrigin(selection);
            switchSection('projects', project);
          }}
          onUpdate={(next) => {
            setSelection((current) => current?.id === next.id ? next : current);
            setRevision((value) => value + 1);
          }}
        />
      ) : <div className="collaboration-panel collaboration-placeholder">请选择或新建{title[section]}</div>}
    </section>
  );
}

function ResourcePanel({
  section, resource, userId, onUpdate, onOpenProject, backToGroup, operationsTarget,
}: {
  section: Section;
  resource: Resource;
  userId: string;
  onUpdate: (resource: Resource) => void;
  onOpenProject: (resource: Resource) => void;
  backToGroup?: { name: string; onBack: () => void };
  operationsTarget?: OperationsTarget;
}) {
  const path = `${section}/${encodeURIComponent(resource.id)}`;
  const [members, setMembers] = useState<Member[]>([]);
  const [projects, setProjects] = useState<Resource[]>([]);
  const [defaultProject, setDefaultProject] = useState<Resource | null>();
  const [name, setName] = useState(resource.name);
  const [error, setError] = useState('');
  const [working, setWorking] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const ownRole = members.find((member) => (member.userId ?? member.memberId) === userId && member.memberType !== 'agent')?.role;
  const active = resource.status === 'active';
  const [operationGroups, setOperationGroups] = useState<{ id: string; name: string }[]>([]);
  const [resourceTarget, setResourceTarget] = useState<OperationsTarget>();

  useEffect(() => {
    const controller = new AbortController();
    void requestCollaboration<Member[]>(`${path}/members`, { signal: controller.signal })
      .then((rows) => {
        if (!controller.signal.aborted) setMembers(rows);
      })
      .catch((failure: unknown) => {
        if (!controller.signal.aborted) setError(messageOf(failure));
      });
    return () => controller.abort();
  }, [path, refresh]);

  useEffect(() => {
    if (section !== 'groups') return;
    const controller = new AbortController();
    void requestCollaboration<{ project: Resource | null }>(`${path}/default-project`, { signal: controller.signal })
      .then(({ project }) => {
        if (!controller.signal.aborted) setDefaultProject(project);
      })
      .catch((failure: unknown) => {
        if (!controller.signal.aborted) setError(messageOf(failure));
      });
    return () => controller.abort();
  }, [path, section]);

  async function run(action: () => Promise<void>) {
    if (working) return;
    setError('');
    setWorking(true);
    try {
      await action();
    } catch (failure) {
      setError(messageOf(failure));
    } finally {
      setWorking(false);
    }
  }

  async function rename(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await run(async () => {
      const next = await requestCollaboration<Resource>(path, { method: 'PATCH', data: { name } });
      onUpdate(next);
    });
  }

  async function saveMember(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const id = String(fields.get('userId') ?? '').trim();
    await run(async () => {
      await requestCollaboration(`${path}/members/${encodeURIComponent(id)}`, {
        method: 'PUT',
        data: { role: fields.get('role') },
      });
      form.reset();
      setRefresh((value) => value + 1);
    });
  }

  return (
    <div className="collaboration-panel">
      {backToGroup && <button type="button" disabled={working} onClick={backToGroup.onBack}>返回{backToGroup.name}</button>}
      <div className="collaboration-panel-heading">
        <h2>{resource.name}</h2>
        {ownRole === 'owner' && <button type="button" disabled={working} onClick={() => void run(async () => {
          const status = active ? 'archived' : 'active';
          onUpdate(await requestCollaboration<Resource>(path, { method: 'PATCH', data: { status } }));
        })}>{active ? '归档' : '恢复'}</button>}
      </div>
      {error && <p className="collaboration-error" role="alert">{error}</p>}
      {(ownRole === 'owner' || ownRole === 'admin') && (
        <form className="collaboration-search" onSubmit={(event) => void rename(event)}>
          <input aria-label="修改名称" required maxLength={160} value={name} onChange={(event) => setName(event.target.value)} />
          <button type="submit" disabled={working || name.trim() === resource.name}>保存名称</button>
        </form>
      )}
      {section === 'groups' ? <>
        <GroupProjects
          path={path}
          onOpenProject={onOpenProject}
          onLoaded={setProjects}
          defaultProject={defaultProject}
          canManage={active && (ownRole === 'owner' || ownRole === 'admin') && defaultProject !== undefined && !working}
          onSetDefault={(projectId) => void run(async () => {
            const { project } = await requestCollaboration<{ project: Resource | null }>(`${path}/default-project`, {
              method: 'PUT', data: { projectId },
            });
            setDefaultProject(project);
          })}
        />
        <GroupMessages path={path} groupId={resource.id} active={active} members={members} projects={projects} defaultProject={defaultProject}
          onOpenProject={active && (ownRole === 'owner' || ownRole === 'admin') ? onOpenProject : undefined}
        />
      </> : <>
        <ProjectGroups path={path} editable={active && (ownRole === 'owner' || ownRole === 'admin')}
          onShareGroups={resource.type === 'operations' ? setOperationGroups : undefined} />
        <ProjectSourceMessages path={path} />
        {resource.type === 'ecommerce' && <ProjectEcommerce key={resource.id} path={path} />}
        {resource.type === 'analytics' && <ProjectAnalytics key={resource.id} path={path} active={active} />}
        {resource.type === 'operations' && <ProjectOperations key={resource.id} path={path} active={active}
          target={resourceTarget ?? operationsTarget} linkedGroups={operationGroups} />}
        <OwnedProjectResources path={path} editable={active && (ownRole === 'owner' || ownRole === 'admin')}
          productionProject={resource.type === 'production' ? resource : undefined}
          onOpenOperations={resource.type === 'operations' ? (runId) => setResourceTarget({ runId }) : undefined} />
      </>}
      <details className="collaboration-details">
        <summary>成员（{members.length}）</summary>
        <ul>{members.map((member) => {
          const id = member.userId ?? member.memberId ?? '';
          return (
            <li key={member.id}>
              <span>{id} · {roleLabel[member.role]}</span>
              {active && ownRole === 'owner' && member.role !== 'owner' && member.memberType !== 'agent' && (
                <button type="button" disabled={working} onClick={() => void run(async () => {
                  await requestCollaboration(`${path}/members/${encodeURIComponent(id)}`, { method: 'DELETE' });
                  setRefresh((value) => value + 1);
                })}>移除</button>
              )}
            </li>
          );
        })}</ul>
        {active && ownRole === 'owner' && (
          <form className="collaboration-form" onSubmit={(event) => void saveMember(event)}>
            <EmployeePicker disabled={working} />
            <label>角色<select name="role"><option value="member">成员</option><option value="admin">管理员</option></select></label>
            <button type="submit" disabled={working}>保存成员</button>
          </form>
        )}
      </details>
    </div>
  );
}

function GroupProjects({ path, onOpenProject, onLoaded, defaultProject, canManage, onSetDefault }: {
  path: string;
  onOpenProject: (project: Resource) => void;
  onLoaded: (projects: Resource[]) => void;
  defaultProject: Resource | null | undefined;
  canManage: boolean;
  onSetDefault: (projectId: string | null) => void;
}) {
  const [page, setPage] = useState<Page<Resource>>();
  const [cursor, setCursor] = useState<string>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    if (page) onLoaded(page.items);
  }, [page, onLoaded]);

  useEffect(() => {
    const controller = new AbortController();
    void requestCollaboration<Page<Resource>>(`${path}/projects`, {
      params: cursor ? { cursor } : undefined,
      signal: controller.signal,
    }).then((result) => {
      if (controller.signal.aborted) return;
      setPage((previous) => cursor && previous
        ? { items: [...previous.items, ...result.items], nextCursor: result.nextCursor }
        : result);
    }).catch((failure: unknown) => {
      if (!controller.signal.aborted) setError(messageOf(failure));
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [path, cursor]);

  return <section className="collaboration-details" aria-label="关联项目">
    <h3>关联项目</h3>
    {defaultProject && <p>默认项目 · {defaultProject.name}</p>}
    {canManage && <button type="button" onClick={() => onSetDefault(null)}>清除默认项目</button>}
    {page?.items.length ? <ul>{page.items.map((project) => (
      <li key={project.id}><button type="button" onClick={() => onOpenProject(project)}>
        {project.name}{project.status === 'archived' ? ' · 已归档' : ''}
      </button>{canManage && project.status === 'active' && project.id !== defaultProject?.id && (
        <button type="button" aria-label={`设为默认项目 ${project.name}`} onClick={() => onSetDefault(project.id)}>设为默认</button>
      )}</li>
    ))}</ul> : !loading && !error && <p>暂无可访问的关联项目</p>}
    {error && <p className="collaboration-error" role="alert">{error}</p>}
    {loading && <p role="status">加载中…</p>}
    {page?.nextCursor && <button type="button" disabled={loading} onClick={() => {
      setLoading(true);
      setError('');
      setCursor(page.nextCursor ?? undefined);
    }}>加载更多项目</button>}
  </section>;
}

function EmployeePicker({ disabled }: { disabled: boolean }) {
  const [search, setSearch] = useState('');
  const [results, setResults] = useState<Employee[]>([]);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void requestCollaboration<Page<Employee>>('directory', {
        params: { q: search.trim(), limit: 25 },
        signal: controller.signal,
      }).then((page) => {
        if (!controller.signal.aborted) {
          setResults(page.items);
          setError('');
        }
      }).catch((failure: unknown) => {
        if (!controller.signal.aborted) {
          setResults([]);
          setError(messageOf(failure));
        }
      });
    }, 240);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [search]);

  return (
    <>
      <label>
        搜索员工
        <input placeholder="姓名或员工 ID" value={search} maxLength={160} disabled={disabled} onChange={(event) => setSearch(event.target.value)} />
      </label>
      <label>
        员工
        <select name="userId" required defaultValue="" disabled={disabled}>
          <option value="">{results.length ? '请选择员工' : '暂无匹配员工'}</option>
          {results.map(({ id, username }) => <option key={id} value={id}>{username} · {id}</option>)}
        </select>
      </label>
      {error && <p className="collaboration-error" role="alert">{error}</p>}
    </>
  );
}

function GroupMessageContent({ content, projectId, groupId }: { content: string; projectId?: string | null; groupId: string }) {
  const lines = content.split('\n');
  const link = lines[lines.length - 1] ?? '';
  const alert = operationsLink(link);
  if (projectId && alert?.projectId === projectId && alert.groupId === groupId && alert.shareId) {
    return <aside className="collaboration-metric-card" aria-label="工作群运维告警">
      <p>{lines.slice(0, -1).join('\n')}</p>
      <a href={link}>查看运维告警证据</a>
    </aside>;
  }
  if (projectId && alert?.projectId === projectId && alert.incidentId) {
    return <aside className="collaboration-metric-card" aria-label="工作群告警调查">
      <p>{lines.slice(0, -1).join('\n')}</p>
      <a href={link}>查看告警事件与调查</a>
    </aside>;
  }
  if (projectId && commerceMetricsLink(link)?.projectId === projectId) {
    return <aside className="collaboration-metric-card" aria-label="工作群经营指标">
      <p>{lines.slice(0, -1).join('\n')}</p>
      <a href={link}>查看经营指标报告</a>
    </aside>;
  }
  return <p>{lines.map((line, index) => <span key={index}>
    {index > 0 && <br />}
    {projectId && commerceReceiptLink.exec(line)?.[1] === projectId ? <a href={line}>查看销售回执</a> : line}
  </span>)}</p>;
}

function GroupMessages({ path, groupId, active, members, projects, defaultProject, onOpenProject }: {
  path: string; groupId: string; active: boolean; members: Member[]; projects: Resource[]; defaultProject: Resource | null | undefined;
  onOpenProject?: (project: Resource) => void;
}) {
  const [projectSource, setProjectSource] = useState<Message>();
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState('');
  const [mentions, setMentions] = useState<Mention[]>([]);
  const [reply, setReply] = useState<Message>();
  const [chosenProject, setProjectId] = useState<string>();
  const projectId = chosenProject ?? defaultProject?.id ?? '';
  const [openQuote, setOpenQuote] = useState<string>();
  const [selectedMember, setSelectedMember] = useState('');
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [readError, setReadError] = useState('');
  const cursor = useRef('0');
  const readInFlight = useRef<Promise<void>>();
  const refreshMessages = useRef<() => Promise<void>>(() => Promise.resolve());
  const pending = useRef<{ body: string; key: string }>();
  const submitting = useRef(false);
  const composer = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    let connected = false;
    let stopStream: (() => void) | undefined;
    let reconnect: number | undefined;
    const append = (page: Page<Message>) => {
      if (controller.signal.aborted) return;
      setReadError('');
      const after = cursor.current;
      const unseen = page.items.filter(({ sequence }) => sequence.length > after.length ||
        (sequence.length === after.length && sequence > after));
      const last = unseen[unseen.length - 1];
      if (!last) return;
      cursor.current = last.sequence;
      setMessages((current) => [...current, ...unseen]);
    };
    const connect = () => {
      reconnect = undefined;
      if (controller.signal.aborted || document.visibilityState !== 'visible' || !navigator.onLine) return;
      stopStream = followGroupMessages<Page<Message>>(path, cursor.current, append, () => {
        if (!controller.signal.aborted) connected = true;
      }, (mayReconnect) => {
        connected = false;
        stopStream = undefined;
        if (mayReconnect && !controller.signal.aborted) reconnect = window.setTimeout(connect, 4_000);
      });
    };
    const read = () => {
      if (readInFlight.current) return readInFlight.current;
      const request = requestCollaboration<Page<Message>>(`${path}/messages`, {
        params: { after: cursor.current },
        signal: controller.signal,
      }).then(append).finally(() => {
        if (readInFlight.current === request) readInFlight.current = undefined;
      });
      readInFlight.current = request;
      return request;
    };
    refreshMessages.current = read;
    const catchUp = () => {
      if (document.visibilityState !== 'visible' || !navigator.onLine || connected) return;
      void read().catch((failure: unknown) => {
        if (!controller.signal.aborted) setReadError(messageOf(failure));
      });
    };
    void read().catch((failure: unknown) => {
      if (!controller.signal.aborted) setReadError(messageOf(failure));
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    connect();
    const timer = window.setInterval(catchUp, 5_000);
    const updateConnection = () => {
      if (document.visibilityState === 'visible' && navigator.onLine) {
        catchUp();
        if (!stopStream && reconnect === undefined) connect();
      } else {
        connected = false;
        stopStream?.();
        stopStream = undefined;
        window.clearTimeout(reconnect);
        reconnect = undefined;
      }
    };
    document.addEventListener('visibilitychange', updateConnection);
    window.addEventListener('online', updateConnection);
    window.addEventListener('offline', updateConnection);
    return () => {
      controller.abort();
      readInFlight.current = undefined;
      stopStream?.();
      window.clearTimeout(reconnect);
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', updateConnection);
      window.removeEventListener('online', updateConnection);
      window.removeEventListener('offline', updateConnection);
    };
  }, [path]);

  async function refresh() {
    setReadError('');
    setLoading(true);
    try {
      await refreshMessages.current();
    } catch (failure) {
      setReadError(messageOf(failure));
    } finally {
      setLoading(false);
    }
  }

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft.trim() || submitting.current || loading || (defaultProject === undefined && chosenProject === undefined) || unavailableProject) return;
    submitting.current = true;
    setSending(true);
    setError('');
    try {
      const payload = { content: draft, mentions, replyToMessageId: reply?.id, projectId: projectId || undefined };
      const body = JSON.stringify(payload);
      const key = pending.current?.body === body ? pending.current.key :
        Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('');
      pending.current = { body, key };
      await requestCollaboration<Message>(`${path}/messages`, {
        method: 'POST',
        data: { ...payload, idempotencyKey: key },
      });
      pending.current = undefined;
      setDraft('');
      setMentions([]);
      setReply(undefined);
      await refreshMessages.current();
    } catch (failure) {
      setError(messageOf(failure));
    } finally {
      submitting.current = false;
      setSending(false);
    }
  }

  const activeProjects = projects.filter((project) => project.status === 'active');
  if (defaultProject && !activeProjects.some((project) => project.id === defaultProject.id)) activeProjects.push(defaultProject);
  const awaitingDefault = defaultProject === undefined && chosenProject === undefined;
  const unavailableProject = Boolean(projectId && !activeProjects.some((project) => project.id === projectId));
  const humanIds = members.filter((member) => member.memberType === 'human')
    .flatMap((member) => member.memberId ? [member.memberId] : []);

  function addMention() {
    if (!humanIds.includes(selectedMember)) return;
    const separator = draft.length && !/\s$/.test(draft) ? ' ' : '';
    const token = '@' + selectedMember;
    const start = draft.length + separator.length;
    if (start + token.length + 1 > 8_000 || mentions.length === 20) return;
    setDraft(draft + separator + token + ' ');
    setMentions([...mentions, { userId: selectedMember, start, end: start + token.length }]);
    setSelectedMember('');
  }

  return (
    <section className="collaboration-messages" aria-label="群消息">
      <div className="collaboration-panel-heading">
        <h3>群消息</h3>
        <button type="button" disabled={loading || sending} onClick={() => void refresh()}>读取后续消息</button>
      </div>
      {(error || readError) && <p className="collaboration-error" role="alert">{error || readError}</p>}
      {messages.length ? (
        <ol>{messages.map((message) => (
          <li key={message.id}>
            <div><strong>{message.senderId}</strong><time dateTime={message.createdAt}>{new Date(message.createdAt).toLocaleString('zh-CN')}</time></div>
            {message.replyToMessageId && <>
              <button type="button" aria-expanded={openQuote === message.id} onClick={() =>
                setOpenQuote((current) => current === message.id ? undefined : message.id)
              }>查看原消息</button>
              {openQuote === message.id && <QuotedMessage path={path} id={message.replyToMessageId} />}
            </>}
            {message.projectId && <small>{projects.find(({ id }) => id === message.projectId)?.name ?? '项目消息'}</small>}
            <GroupMessageContent content={message.content} projectId={message.projectId} groupId={groupId} />
            {active && <button type="button" disabled={sending} onClick={() => {
              setReply(message);
              if (message.projectId) setProjectId(message.projectId);
              composer.current?.focus();
            }}>回复</button>}
            {onOpenProject && <button type="button" aria-expanded={projectSource?.id === message.id}
              onClick={() => setProjectSource((current) => current?.id === message.id ? undefined : message)}
            >关联到项目</button>}
          </li>
        ))}</ol>
      ) : <p className="collaboration-empty">{loading ? '加载中…' : '群内暂无消息'}</p>}
      {projectSource && onOpenProject && <MessageProjectForm key={projectSource.id} path={path} source={projectSource}
        onCancel={() => setProjectSource(undefined)} onOpen={onOpenProject} />}
      {active && <form className="collaboration-form" onSubmit={(event) => void send(event)}>
        {(awaitingDefault || projectId || activeProjects.length > 0) && (
          <label>消息项目 · 仅群内项目成员可见
            <select name="projectId" value={awaitingDefault ? "__loading" : projectId} disabled={sending} onChange={(event) => setProjectId(event.target.value)}>
              {awaitingDefault && <option value="__loading" disabled>正在读取默认项目…</option>}
              <option value="">普通群聊</option>
              {unavailableProject && <option value={projectId} disabled>原项目不可用</option>}
              {activeProjects.map((project) => (
                <option key={project.id} value={project.id}>{project.name} · {project.id}</option>
              ))}
            </select>
          </label>
        )}
        {reply && <div className="collaboration-reply">
          <span>回复 {reply.senderId} · {reply.content.slice(0, 120)}</span>
          <button type="button" disabled={sending} onClick={() => setReply(undefined)}>取消回复</button>
        </div>}
        {humanIds.length > 0 && (
          <div className="collaboration-search">
            <select aria-label="提及成员" value={selectedMember} disabled={sending} onChange={(event) => setSelectedMember(event.target.value)}>
              <option value="">提及成员</option>
              {humanIds.map((id) => <option key={id} value={id}>{id}</option>)}
            </select>
            <button type="button" disabled={!selectedMember || sending || mentions.length === 20} onClick={addMention}>插入提及</button>
          </div>
        )}
        <textarea ref={composer} aria-label="发送群消息" placeholder="输入群消息" value={draft} rows={3} maxLength={8_000} disabled={sending} onChange={(event) => {
          const text = event.target.value;
          setMentions(mentions.filter(({ userId, start, end }) => text.slice(start, end) === '@' + userId));
          setDraft(text);
        }} />
        <button className="collaboration-primary" disabled={!draft.trim() || sending || loading || awaitingDefault || unavailableProject} type="submit">发送</button>
      </form>}
    </section>
  );
}

function QuotedMessage({ path, id, source = false }: { path: string; id: string; source?: boolean }) {
  const [message, setMessage] = useState<Message>();
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    void requestCollaboration<Message>(`${path}/${source ? 'source-messages' : 'messages'}/${encodeURIComponent(id)}`, {
      signal: controller.signal,
    }).then((result) => {
      if (!controller.signal.aborted) setMessage(result);
    }).catch((failure: unknown) => {
      if (!controller.signal.aborted) setError(messageOf(failure));
    });
    return () => controller.abort();
  }, [path, id, source]);

  if (error) return <p className="collaboration-error" role="alert">{error}</p>;
  if (!message) return <p role="status">正在读取原消息…</p>;
  return <blockquote className="collaboration-reply"><strong>{message.senderId}</strong><p>{message.content}</p></blockquote>;
}

async function allGroups<T>(path: string, signal: AbortSignal) {
  const items: T[] = [];
  const cursors = new Set<string>();
  let cursor: string | undefined;
  do {
    const page: Page<T> = await requestCollaboration<Page<T>>(path, { params: { ...(cursor ? { cursor } : {}), limit: 100 }, signal });
    items.push(...page.items);
    cursor = page.nextCursor ?? undefined;
    if (cursor && cursors.has(cursor)) throw new Error('工作群分页标记重复。');
    if (cursor) cursors.add(cursor);
  } while (cursor);
  return { items, nextCursor: null };
}

function ProjectGroups({ path, editable, onShareGroups }: {
  path: string; editable: boolean; onShareGroups?: (groups: { id: string; name: string }[]) => void;
}) {
  const [links, setLinks] = useState<Page<LinkedGroup> | null>(null);
  const [groups, setGroups] = useState<Resource[]>([]);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    void Promise.all([
      onShareGroups ? allGroups<LinkedGroup>(`${path}/groups`, signal) : requestCollaboration<Page<LinkedGroup>>(`${path}/groups`, { signal }),
      onShareGroups ? allGroups<Resource>('groups', signal) : requestCollaboration<Page<Resource>>('groups', { params: { limit: 100 }, signal }),
    ]).then(([linked, available]) => {
      if (signal.aborted) return;
      setLinks(linked);
      setGroups(available.items);
      const allowed = new Set(linked.items.map(({ resourceId }) => resourceId));
      onShareGroups?.(available.items.filter(({ id, status }) => status === 'active' && allowed.has(id)));
    }).catch((failure: unknown) => {
      if (!signal.aborted) setError(messageOf(failure));
    });
    return () => controller.abort();
  }, [path, refresh, onShareGroups]);

  async function link(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const groupId = new FormData(event.currentTarget).get('groupId');
    if (typeof groupId !== 'string' || !groupId) return;
    setWorking(true);
    setError('');
    try {
      await requestCollaboration(`${path}/groups/${encodeURIComponent(groupId)}`, { method: 'PUT', data: {} });
      setRefresh((value) => value + 1);
    } catch (failure) {
      setError(messageOf(failure));
    } finally {
      setWorking(false);
    }
  }

  async function loadMoreLinks() {
    if (!links?.nextCursor) return;
    setWorking(true);
    setError('');
    try {
      const page = await requestCollaboration<Page<LinkedGroup>>(`${path}/groups`, { params: { cursor: links.nextCursor } });
      setLinks({ items: [...links.items, ...page.items], nextCursor: page.nextCursor });
    } catch (failure) {
      setError(messageOf(failure));
    } finally {
      setWorking(false);
    }
  }

  async function unlink(groupId: string) {
    setWorking(true);
    setError('');
    try {
      await requestCollaboration(`${path}/groups/${encodeURIComponent(groupId)}`, { method: 'DELETE' });
      setRefresh((value) => value + 1);
    } catch (failure) {
      setError(messageOf(failure));
    } finally {
      setWorking(false);
    }
  }

  const enabled = groups.filter((group) => group.status === 'active' && !links?.items.some((item) => item.resourceId === group.id));
  return (
    <section className="collaboration-details" aria-label="关联工作群">
      <h3>关联工作群</h3>
      {error && <p className="collaboration-error" role="alert">{error}</p>}
      {!links ? <p>加载中…</p> : links.items.length ? <ul>{links.items.map((item) => (
        <li key={item.id}>
          {groups.find((group) => group.id === item.resourceId)?.name ?? item.resourceId}
          {editable && <button type="button" disabled={working} onClick={() => void unlink(item.resourceId)}>解除关联</button>}
        </li>
      ))}</ul> : <p className="collaboration-empty">暂无关联工作群</p>}
      {links?.nextCursor && <button type="button" disabled={working} onClick={() => void loadMoreLinks()}>加载更多</button>}
      {editable && enabled.length > 0 && (
        <form className="collaboration-form" onSubmit={(event) => void link(event)}>
          <label>工作群<select name="groupId" required defaultValue=""><option value="">请选择</option>
            {enabled.map((group) => <option key={group.id} value={group.id}>{group.name}</option>)}
          </select></label>
          <button type="submit" disabled={working}>关联</button>
        </form>
      )}
    </section>
  );
}

function MessageProjectForm({ path, source, onCancel, onOpen }: {
  path: string;
  source: Message;
  onCancel: () => void;
  onOpen: (project: Resource) => void;
}) {
  const [mode, setMode] = useState(source.projectId ? 'existing' : 'create');
  const [search, setSearch] = useState('');
  const [projects, setProjects] = useState<Resource[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const lock = useRef(false);

  useEffect(() => {
    if (mode !== 'existing') return;
    const controller = new AbortController();
    setLoading(true);
    setProjects([]);
    const timer = window.setTimeout(() => {
      const request = source.projectId
        ? requestCollaboration<Resource>(`projects/${encodeURIComponent(source.projectId)}`, { signal: controller.signal }).then((project) => [project])
        : requestCollaboration<Page<Resource>>('projects', { params: { q: search.trim() }, signal: controller.signal }).then((page) => page.items);
      void request.then((items) => {
        if (!controller.signal.aborted) setProjects(items.filter(({ status }) => status === 'active'));
      }).catch((failure: unknown) => {
        if (!controller.signal.aborted) setError(messageOf(failure));
      }).finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    }, 200);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [mode, search, source.projectId]);

  async function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (lock.current || (mode === 'existing' && loading)) return;
    const fields = new FormData(event.currentTarget);
    const id = String(fields.get('projectId') ?? '');
    if (mode === 'existing' && !projects.some((project) => project.id === id)) return;
    const endpoint = `${path}/messages/${encodeURIComponent(source.id)}/projects`;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      const project = mode === 'create'
        ? await requestCollaboration<Resource>(endpoint, { method: 'POST', data: { name: fields.get('name'), type: fields.get('type') } })
        : await requestCollaboration<Resource>(`${endpoint}/${encodeURIComponent(id)}`, { method: 'PUT' });
      onOpen(project);
    } catch (failure) {
      setError(messageOf(failure));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  return <form className="collaboration-form" aria-label="从消息关联项目" onSubmit={(event) => void confirm(event)}>
    <blockquote className="collaboration-reply">{source.content.slice(0, 160)}</blockquote>
    {!source.projectId && <label>项目操作
      <select value={mode} disabled={busy} onChange={(event) => { setError(''); setMode(event.target.value); }}>
        <option value="create">新建项目</option><option value="existing">关联已有项目</option>
      </select>
    </label>}
    {mode === 'create' ? <>
      <label>项目名称<input name="name" required maxLength={160} disabled={busy} /></label>
      <label>项目类型<select name="type" disabled={busy}>
        {Object.entries(types.projects).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select></label>
    </> : <>
      {!source.projectId && <label>搜索项目<input value={search} maxLength={160} disabled={busy}
        onChange={(event) => { setError(''); setSearch(event.target.value); }} /></label>}
      <label>已有项目<select name="projectId" defaultValue="" required disabled={busy || loading || !projects.length}>
        <option value="">{loading ? '搜索中…' : '请选择项目'}</option>
        {projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
      </select></label>
    </>}
    {error && <p role="alert" className="collaboration-error">{error}</p>}
    <button type="submit" className="collaboration-primary" disabled={busy || (mode === 'existing' && (loading || !projects.length))}>确认关联</button>
    <button type="button" disabled={busy} onClick={onCancel}>取消</button>
  </form>;
}

type ProjectSource = { id: string; groupId: string; groupName: string; createdAt: string };

function ProjectSourceMessages({ path }: { path: string }) {
  const [page, setPage] = useState<Page<ProjectSource>>();
  const [cursor, setCursor] = useState<string>();
  const [open, setOpen] = useState<string>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    void requestCollaboration<Page<ProjectSource>>(`${path}/source-messages`, {
      params: cursor ? { cursor } : undefined,
      signal: controller.signal,
    }).then((result) => {
      if (controller.signal.aborted) return;
      setPage((previous) => cursor && previous
        ? { items: [...previous.items, ...result.items], nextCursor: result.nextCursor }
        : result);
    }).catch((failure: unknown) => {
      if (!controller.signal.aborted) setError(messageOf(failure));
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [path, cursor]);

  return <section className="collaboration-details" aria-label="项目来源消息">
    <h3>来源消息</h3>
    {error && <p className="collaboration-error" role="alert">{error}</p>}
    {loading && <p role="status">正在读取来源消息…</p>}
    {page?.items.length ? <ul>{page.items.map((source) => (
      <li key={source.id}>
        <span>{source.groupName} · <time dateTime={source.createdAt}>{new Date(source.createdAt).toLocaleString('zh-CN')}</time></span>
        <button type="button" aria-expanded={open === source.id} onClick={() =>
          setOpen((current) => current === source.id ? undefined : source.id)
        }>查看原消息</button>
        {open === source.id && <QuotedMessage path={path} id={source.id} source />}
      </li>
    ))}</ul> : !loading && !error && <p>暂无可访问的来源消息</p>}
    {page?.nextCursor && <button type="button" disabled={loading} onClick={() => {
      setError('');
      setLoading(true);
      setCursor(page.nextCursor ?? undefined);
    }}>加载更多来源</button>}
  </section>;
}
