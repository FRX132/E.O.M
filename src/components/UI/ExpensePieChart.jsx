import React from 'react';
import { PieChart, Pie, Cell, ResponsiveContainer, Tooltip } from 'recharts';

// Separate module so recharts is only downloaded when the chart is shown.
export default function ExpensePieChart({ data, colors, currency }) {
  return (
    <ResponsiveContainer width="100%" height={160} minWidth={0} minHeight={0}>
      <PieChart>
        <Pie data={data} cx="50%" cy="50%" innerRadius="60%" outerRadius="90%" paddingAngle={5} dataKey="value" stroke="none">
          {data.map((entry, index) => (
            <Cell key={`cell-${index}`} fill={colors[index % colors.length]} />
          ))}
        </Pie>
        <Tooltip formatter={(value) => `${currency}${value.toLocaleString()}`} />
      </PieChart>
    </ResponsiveContainer>
  );
}
