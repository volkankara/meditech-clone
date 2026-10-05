module.exports = {
  apps: [
    {
      name: "dosya-merkezi-api",
      script: "server/index.ts",
      interpreter: "./node_modules/.bin/tsx",
      cwd: "/opt/filehub/current",
      instances: 1,
      exec_mode: "fork",
      env_file: "/etc/filehub/filehub.env",
      max_memory_restart: "768M",
      time: true,
      merge_logs: true,
    },
    {
      name: "dosya-merkezi-dms-worker",
      script: "server/scripts/document-worker.ts",
      interpreter: "node",
      node_args: "--env-file=/etc/filehub/filehub.env --import tsx",
      cwd: "/opt/filehub/current",
      instances: 1,
      exec_mode: "fork",
      max_memory_restart: "768M",
      time: true,
      merge_logs: true,
    },
  ],
};
