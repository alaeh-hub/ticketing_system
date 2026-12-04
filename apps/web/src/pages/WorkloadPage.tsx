import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { STATUSES, STATUS_LABELS } from "@ticketing/shared";
import { api } from "../api";
import { Avatar } from "../components/Badges";
import { useLayout } from "../components/Layout";
import { errMsg } from "../util";

export function WorkloadPage() {
  const { project } = useLayout();
  const data = useQuery({ queryKey: ["workload", project.id], queryFn: () => api.workload(project.id), refetchInterval: 60_000 });

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Workload</h1>
          <p className="muted">Who is carrying what in {project.name}. Click a person to see their tickets.</p>
        </div>
      </div>
      {data.isError && <div className="banner error">{errMsg(data.error)}</div>}
      {data.isPending && <div className="skeleton" style={{ height: 200 }} role="status" aria-label="Loading" />}
      {data.data && data.data.length === 0 && (
        <div className="empty">
          <h2>No tickets yet</h2>
          <p className="muted">Workload appears once tickets exist.</p>
        </div>
      )}
      {data.data && data.data.length > 0 && (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Person</th>
                {STATUSES.map((s) => <th key={s} className="num">{STATUS_LABELS[s]}</th>)}
                <th className="num">Overdue</th>
              </tr>
            </thead>
            <tbody>
              {data.data.map((r) => (
                <tr key={r.user?.id ?? "none"}>
                  <td>
                    {r.user ? (
                      <Link to={`/?view=list&assignee=${r.user.id}`} className="assignee"><Avatar name={r.user.name} size={22} />{r.user.name}</Link>
                    ) : (
                      <Link to="/?view=list&assignee=none" className="unassigned">Unassigned</Link>
                    )}
                  </td>
                  {STATUSES.map((s) => <td key={s} className="num">{r.counts[s] || <span className="muted">0</span>}</td>)}
                  <td className={`num ${r.overdue ? "overdue" : ""}`}>{r.overdue || <span className="muted">0</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
