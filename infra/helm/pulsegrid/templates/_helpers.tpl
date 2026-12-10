{{- define "pulsegrid.name" -}}
{{- default .Chart.Name .Values.nameOverride | trunc 63 | trimSuffix "-" -}}
{{- end -}}

{{- define "pulsegrid.fullname" -}}
{{- if .Values.fullnameOverride -}}
{{- .Values.fullnameOverride | trunc 63 | trimSuffix "-" -}}
{{- else -}}
{{- $name := default .Chart.Name .Values.nameOverride -}}
{{- if contains $name .Release.Name -}}
{{- .Release.Name | trunc 63 | trimSuffix "-" -}}
{{- else -}}
{{- printf "%s-%s" .Release.Name $name | trunc 63 | trimSuffix "-" -}}
{{- end -}}
{{- end -}}
{{- end -}}

{{- define "pulsegrid.labels" -}}
helm.sh/chart: {{ printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" | trunc 63 | trimSuffix "-" }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
app.kubernetes.io/part-of: pulsegrid
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
{{- end -}}

{{- define "pulsegrid.controlPlaneServiceAccountName" -}}
{{- if .Values.controlPlane.serviceAccount.create -}}
{{- default (printf "%s-control-plane" (include "pulsegrid.fullname" .)) .Values.controlPlane.serviceAccount.name -}}
{{- else -}}
{{- default "default" .Values.controlPlane.serviceAccount.name -}}
{{- end -}}
{{- end -}}

{{- define "pulsegrid.otelCollectorServiceAccountName" -}}
{{- if .Values.otelCollector.serviceAccount.create -}}
{{- default (printf "%s-otel-collector" (include "pulsegrid.fullname" .)) .Values.otelCollector.serviceAccount.name -}}
{{- else -}}
{{- default "default" .Values.otelCollector.serviceAccount.name -}}
{{- end -}}
{{- end -}}

{{- define "pulsegrid.controlPlaneClusterRoleName" -}}
{{- printf "%s-control-plane" (include "pulsegrid.fullname" .) -}}
{{- end -}}

{{- define "pulsegrid.otelCollectorClusterRoleName" -}}
{{- printf "%s-otel-collector" (include "pulsegrid.fullname" .) -}}
{{- end -}}

{{- define "pulsegrid.clusterRoleName" -}}
{{- include "pulsegrid.otelCollectorClusterRoleName" . -}}
{{- end -}}
